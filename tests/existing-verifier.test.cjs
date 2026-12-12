const {test} = require('node:test');
const assert = require('node:assert/strict');
const {existingVerifier} = require('../functions/existing-verifier');
const sha = 'a'.repeat(40);
const problem = 'ak-' + '1'.repeat(24);
const start = {action:'start', problem_id:problem, repository:'https://github.com/bold-lab-ai/example'};
const refresh = {action:'refresh', problem_id:problem};

function setup({dispatchError, skip=false, head=sha, visibility='private', category='method', missing=false,permission='write'}={}) {
  const saved = {category}, history = new Map(), calls = [];
  const snap = {exists:true, data:()=>({...saved})};
  const ref = {get:async()=>snap, collection:()=>({doc:id=>id})};
  const db = {collection:()=>({doc:()=>ref}),runTransaction:cb=>cb({get:()=>snap,set:(id,x)=>history.set(id,x),
    update:(_,data)=>Object.assign(saved,data)})};
  let requestId, clock=100;
  const github = async (method,path,body) => {
    calls.push([method,path]);
    if (method === 'POST') {
      requestId=body.inputs.request_id;
      if (dispatchError) throw dispatchError;
      return {workflow_run_id:98};
    }
    if (path.endsWith('/permission')) return {user:{id:7},permission};
    if (path.endsWith('/example')) return {full_name:'bold-lab-ai/example',visibility,default_branch:'main'};
    if (path.endsWith('/commits/main')) return {sha};
    if (path.endsWith('/verifier-smoke.yml')) {
      if (missing) throw Object.assign(Error(),{status:404});
      return {id:3,state:'active',path:'.github/workflows/verifier-smoke.yml'};
    }
    const run={id:98,head_sha:head,event:'workflow_dispatch',workflow_id:3,run_attempt:1,
      display_title:'BOLD verifier sample '+requestId,status:'completed',conclusion:'success'};
    if (path.includes('/runs?')) return {workflow_runs:[run]};
    if (path.endsWith('/runs/98')) return run;
    if (path.endsWith('/jobs?per_page=100')) return {jobs:[{name:'sample',conclusion:'success',
      steps:[{name:'Score sample submission',conclusion:skip?'skipped':'success'}]}]};
    throw Error(path);
  };
  const check=existingVerifier({db,github,org:'bold-lab-ai',now:()=>clock,error:(code,msg)=>Object.assign(Error(msg),{code})});
  return {go:(input,editor=true)=>check(input,()=>editor,async()=>({githubId:'7',github:'member'})),calls,history,saved};
}

test('one dispatch scores the selected revision and keeps red-team review pending', async()=>{
  const x=setup();
  const queued=await x.go(start);
  assert.equal(queued.status,'queued');
  assert.equal((await x.go(start)).id,queued.id);
  const done=await x.go(refresh);
  assert.equal(done.status,'passed');
  assert.equal(done.commit,sha);
  assert.equal(done.red_team,'awaiting_protocol');
  assert.equal(x.saved.stage,undefined);
  assert.equal((await x.go(start)).id,done.id);
  assert.equal(x.calls.filter(c=>c[0]==='POST').length,1);
  assert.notEqual((await x.go({...start,previous_id:done.id})).id,done.id);
  assert.equal(x.history.size,2);
});

test('a permission failure, external repository or category cannot start the workflow', async()=>{
  const x=setup();
  await assert.rejects(x.go(start,false), /submitter/);
  await assert.rejects(x.go({...start,repository:'https://github.com/another/example'}), /lab GitHub/);
  assert.equal(x.calls.length,0);
  const reader=setup({permission:'read'});
  await assert.rejects(reader.go(start), /write access/);
  assert.ok(reader.calls.every(([method])=>method==='GET'));
  await assert.rejects(setup({category:'benchmark'}).go(start), /active method/);
  await assert.rejects(setup({visibility:'public'}).go(start), /internal repository/);
  await assert.rejects(setup({missing:true}).go(start), /verifier-smoke/);
  await assert.rejects(x.go({...start,expected_ref:'b'.repeat(40)}), /revision differs/);
});

test('a skipped score or changed revision cannot pass, even if GitHub returns success', async()=>{
  for (const opts of [{skip:true},{head:'b'.repeat(40)}]) {
    const x=setup(opts);
    await x.go(start);
    assert.equal((await x.go(refresh)).status,'failed');
  }
});

test('refresh finds a dispatched run after a lost HTTP response; a rejection is visible', async()=>{
  const x=setup({dispatchError:Error('connection closed')});
  assert.equal((await x.go(start)).run_id,null);
  assert.equal((await x.go(refresh)).status,'passed');
  assert.equal(x.calls.filter(c=>c[0]==='POST').length,1);
  const denied=await setup({dispatchError:Object.assign(Error(),{status:403})}).go(start);
  assert.equal(denied.status,'failed');
  assert.match(denied.detail,/Actions write/);
});
