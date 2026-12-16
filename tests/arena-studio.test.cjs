const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const registry = require('../functions/benchmark-registry');
const via = require('../functions/agent-via');

const problem_id = 'ak-' + '1'.repeat(24);
const target = {problem_id, project_id:'card-1', project_board:'research'};
const owner = 'owner@example.invalid', admin = 'admin@example.invalid', member = 'member@example.invalid';
const revision = 'e'.repeat(64), spec_sha256 = '3'.repeat(64), lock_sha256 = '2'.repeat(64);
const demoKey = crypto.randomBytes(32).toString('hex');
const demoEnv = {FUNCTIONS_EMULATOR:'true', BOLD_ARENA_BRIDGE_LOCAL_PORT:'18881', BOLD_ARENA_BRIDGE_LOCAL_KEY:demoKey};
function snapshot(){
  return {...target, id:'0123456789abcdef', title:'Research', summary:'Test a method', visibility:'bold_only',
    can_publish:true, question_choices:[], messages:[{role:'user',content:'A note'}], draft_yaml:'title: Research',
    valid:false, validation_error:'Need a metric', missing_decisions:['metric'], confirmed_slots:['objective'],
    frozen:false, spec_sha256:'', build:null, build_job:null, shipment:null, revision, source_changed:false};
}
class ProblemError extends Error {
  constructor(code,message){super(message);this.code=code;}
}
function fixture({token, denied, env=demoEnv, remote=() => Response.json(snapshot())}={}){
  const calls = [];
  const problem = {title:'Research', objective:'Test a method', significance:'Help lab members', difficulties:'Cost',
    existing_solutions:'Exhaustive search', notes:'Private note', createdBy:owner, projects:[{id:'card-1',board:'research'}]};
  const data = new Map([['problemBank/'+problem_id,problem],['boards/research/cards/card-1',{title:'Related project'}]]);
  const rows = {get:async()=>({docs:[]})};
  const collection = path => ({doc:id => {
    const key = path+'/'+id;
    return {get:async()=>({id,exists:data.has(key),data:()=>data.get(key)}),collection:n=>collection(key+'/'+n)};
  },where:()=>rows,orderBy:()=>({limit:()=>rows})});
  const db = {collection,runTransaction:fn=>fn({get:ref=>ref.get()})};
  const {benchmarkRegistry} = registry({db,readDirectory:async()=>({projects:[]}),onCall:(_,fn)=>fn,HttpsError:ProblemError,
    callerEmail:r=>{if (!r.auth?.slack) throw new ProblemError('unauthenticated','Slack required');return r.auth.email.toLowerCase();},
    isFullWrite:async e=>e===admin, access:{groupFor:async()=>"internal",can:async(_,area,op)=>area==='problem-bank' && op!==denied,
      requireAccess:async(_,area,op)=>{if (area==='problem-bank' && op===denied) throw new ProblemError('permission-denied','Access denied');}},
    arenaBridge:{env,fetch:async(url,opts)=>{calls.push({url,...opts});return remote(JSON.parse(opts.body));}}});
  const call = (operation='open',payload={},email=owner,extra={}) => benchmarkRegistry({
    auth:email ? {slack:true,email,token} : null,data:{action:'arena_studio',operation,...target,payload,...extra}});
  return {call,calls,problem,data,benchmarkRegistry};
}
test('Studio signs only the latest Problem Bank brief and authorized project with a fresh nonce',async()=>{
  const {call, calls, problem} = fixture();
  assert.deepEqual(await call('open',{},owner.toUpperCase()),snapshot());
  const a = calls[0], headers = new Headers(a.headers), body = JSON.parse(a.body);
  assert.equal(a.url,'http://127.0.0.1:18881/api/bold/internal/problem-bank');
  assert.equal(a.method,'POST');
  assert.equal(a.redirect,'error');
  const stamp = headers.get('X-BOLD-Timestamp'), nonce = headers.get('X-BOLD-Nonce');
  assert.ok(Math.abs(Number(stamp)-Date.now()/1000)<5);
  assert.match(nonce,/^[0-9a-f]{32}$/);
  assert.equal(headers.get('X-BOLD-Signature'),crypto.createHmac('sha256',demoKey).update(stamp+'.'+nonce+'.'+a.body).digest('hex'));
  assert.deepEqual(body,{operation:'open',email:owner,can_publish:true,...target,title:problem.title,summary:body.summary,payload:{}});
  for (const text of [problem.objective,problem.significance,problem.difficulties,problem.existing_solutions]) assert.ok(body.summary.includes(text));
  assert.ok(!a.body.includes(problem.notes));
  problem.title = 'Edited';
  problem.significance = 'T'.repeat(8000);
  await call('status');
  assert.equal(JSON.parse(calls[1].body).title,'Edited');
  assert.ok(JSON.parse(calls[1].body).summary.length<=4000);
  assert.notEqual(new Headers(calls[1].headers).get('X-BOLD-Nonce'),nonce);
});
test('Only signed-in members with view and change can open an active method',async()=>{
  const {call,calls,problem,data} = fixture();
  await assert.rejects(call('open',{},null),{code:'unauthenticated'});
  for (const denied of ['change','view']) await assert.rejects(fixture({denied}).call(),{code:'permission-denied'});
  await assert.rejects(via.run(via.own({name:'Test'}),()=>call()),{code:'permission-denied'});
  await assert.rejects(call('open',{},'robot@agents.invalid'),{code:'permission-denied'});
  for (const category of ['open_question','benchmark']) {
    problem.category=category;
    await assert.rejects(call(),{code:'failed-precondition'});
  }
  problem.category='method';
  problem.archived=true;
  await assert.rejects(call(),{code:'failed-precondition'});
  problem.archived=false;
  data.delete('boards/research/cards/card-1');
  await assert.rejects(call(),{code:'failed-precondition'});
  data.set('boards/other/cards/card-1',{title:'Unrelated'});
  await assert.rejects(call('open',{},owner,{project_board:'other'}),{code:'failed-precondition'});
  await assert.rejects(call('open',{},owner,{project_id:''}),{code:'invalid-argument'});
  assert.equal(calls.length,0);
});
test('A standalone verifier keeps both project fields empty',async()=>{
  const blank={project_id:'',project_board:''};
  const {call,calls} = fixture({remote:()=>Response.json({...snapshot(),...blank})});
  await call('open',{},owner,blank);
  const sent=JSON.parse(calls[0].body);
  assert.equal(sent.project_id,'');
  assert.equal(sent.project_board,'');
});
test('Only the creator or an administrator can share publicly or publish',async()=>{
  const {call,calls}=fixture({remote:body=>Response.json({...snapshot(),can_publish:body.can_publish})});
  for (const [op,payload] of [['visibility',{visibility:'public',revision,spec_sha256}],['publish',{revision,spec_sha256,lock_sha256}]]) {
    await assert.rejects(call(op,payload,member),{code:'permission-denied'});
    assert.equal((await call(op,payload,owner)).can_publish,true);
    assert.equal((await call(op,payload,admin)).can_publish,true);
  }
  assert.equal((await call('message',{revision,message:'Question'},member)).can_publish,false);
  assert.equal(calls.length,5);
});
test('The connector limits each operation, requires revision checks and preserves YAML whitespace',async()=>{
  const {call,calls}=fixture();
  const valid = {open:{refresh_source:true,revision},status:{},message:{message:'Metric?',revision},yaml:{yaml:'a:\n  b: 1\n',revision},
    confirm:{revision},freeze:{revision},unfreeze:{revision},build:{feedback:'Please check',revision},cancel:{revision},
    visibility:{visibility:'bold_only',spec_sha256,revision},publish:{spec_sha256,lock_sha256,revision}};
  for(const [op,payload] of Object.entries(valid)){
    await call(op,payload);
    assert.deepEqual(JSON.parse(calls.at(-1).body).payload,payload);
    if(op!=='status') await assert.rejects(call(op,{...payload,revision:''}),{code:'invalid-argument'});
  }
  for (const [op,payload] of [['unknown',{}],['__proto__',{}],['status',{url:'https://example.invalid'}],['open',{refresh_source:true}],
    ['message',{revision,message:' '.repeat(3)}],['message',{revision,message:'m'.repeat(16001)}],['yaml',{revision,yaml:'y'.repeat(100001)}],
    ['build',{revision,feedback:'f'.repeat(8001)}],['visibility',{revision,visibility:'public'}],['publish',{revision,spec_sha256}],
    ['publish',{revision,spec_sha256,lock_sha256,can_publish:true}]]) await assert.rejects(call(op,payload),{code:'invalid-argument'});
  assert.equal(calls.length,Object.keys(valid).length);
});
test('The emulator never uses a production key or a browser-supplied target',async()=>{
  for(const env of [{}, {BOLD_ARENA_BRIDGE_KEY:'x'.repeat(31)}, {...demoEnv,BOLD_ARENA_BRIDGE_LOCAL_PORT:'8000@malicious'},
    {BOLD_PREVIEW:'1',BOLD_ARENA_BRIDGE_KEY:demoKey},{FUNCTIONS_EMULATOR:'true',BOLD_ARENA_BRIDGE_KEY:demoKey}]){
    const {call,calls}=fixture({env});
    await assert.rejects(call(),{code:'failed-precondition'});
    assert.equal(calls.length,0);
  }
  const {call,calls}=fixture({env:{BOLD_ARENA_BRIDGE_KEY:demoKey,BOLD_ARENA_BRIDGE_LOCAL_PORT:'9999'}});
  await call();
  assert.equal(calls[0].url,'https://arena.bold-lab.ai/api/bold/internal/problem-bank');
});
test('Studio strips unlisted fields and rejects wrong workspaces, unsafe URLs and oversized responses',async()=>{
  const raw=snapshot(), {call}=fixture({remote:()=>Response.json(raw)});
  raw._token='hidden';
  raw.messages[0].email=owner;
  assert.deepEqual(await call(),snapshot());
  for (const changes of [{project_board:'wrong'},{project_id:'wrong'},{problem_id:'wrong'},{visibility:'unlisted'},
    {revision:''},{messages:[{role:'system',content:'Private'}]},{shipment:{page_url:'https://example.invalid/',verifier_id:'1'.repeat(16),lock_sha256}},
    {draft_yaml:'z'.repeat(2000000)}]) {
    const f=fixture({remote:()=>Response.json({...snapshot(),...changes})});
    await assert.rejects(f.call(),{code:'unavailable'});
  }
});
test('Studio errors preserve actionable status and keep backend details private',async()=>{
  for (const [status,code] of [[403,'permission-denied'],[404,'not-found'],[409,'aborted'],[500,'unavailable']]){
    const {call}=fixture({remote:()=>new Response('Internal secret',{status})});
    await assert.rejects(call(),e=>e.code===code && !e.message.includes('secret'));
  }
});

test('Problem details expose connector availability without sending the brief or leaking the key',async()=>{
  for (const [options,enabled] of [[{},true],[{denied:'change'},false],[{env:{}},false]]) {
    const {call,calls,problem}=fixture(options);
    const details=await call('status',{},owner,{action:'get'});
    assert.equal(details.problem.arena_studio_enabled,enabled);
    assert.ok(!JSON.stringify(details).includes(demoKey));
    problem.archived=true;
    assert.equal((await call('status',{},owner,{action:'get'})).problem.arena_studio_enabled,false);
    assert.equal(calls.length,0);
  }
});
test('A shipped workspace returns the pinned build checks without task credentials or worker logs',async()=>{
  const verifier_id='1'.repeat(16);
  const expected = {...snapshot(),valid:true,frozen:true,spec_sha256,
    build:{passed:true,lock_sha256,checks:[{name:'known_score',passed:true}]},
    build_job:{status:'done',message:'Complete'},
    shipment:{verifier_id,page_url:'https://arena.bold-lab.ai/verifiers/'+verifier_id,lock_sha256}};
  const actual=structuredClone(expected);
  actual.build.checks[0].stdout='worker logs';
  actual.shipment.key='hidden';
  const {call}=fixture({remote:()=>Response.json(actual)});
  assert.deepEqual(await call('status'),expected);
});

test('the Problem Bank receives only the fields needed to answer a choice',async()=>{
  const option={label:'Steps',description:'Small test',value:'4, 8, 16',recommended:true};
  const {call}=fixture({remote:()=>Response.json({...snapshot(),question_choices:[{label:'Choose a sweep',
    options:[{...option,private_log:'private'},{...option,recommended:false}]}]})});
  const doc=await call();
  assert.deepEqual(doc.question_choices,[{label:'Choose a sweep',options:[option,{...option,recommended:false}]}]);
});

test('The Keycloak switch protects catalogue, private records and every signed Studio operation',async()=>{
  const enable=({data})=>{
    data.set('settings/problemBankAuth',{requireKeycloak:true});
    data.set('people/UOWNER',{email:owner});
  };
  const denied=fixture();
  enable(denied);
  for(const action of ['list','get','family','open_choices','search','benchmark_catalogue','create','issue_verifier_handoff'])
    await assert.rejects(denied.benchmarkRegistry({auth:{slack:true,email:owner},data:{action,...target,auth_provider:'keycloak'}}),{code:'permission-denied'});
  await assert.rejects(denied.call('open',{},owner,{auth_provider:'keycloak'}),{code:'permission-denied'});
  assert.equal(denied.calls.length,0);
  const token={email:owner,boldKeycloakUntil:Date.now()+60000,boldKeycloakSub:'identity',boldKeycloakSlack:'UOWNER',boldKeycloakEmail:owner,
    firebase:{sign_in_provider:'oidc.keycloak',identities:{'oidc.slack':['UOWNER'],'oidc.keycloak':['identity']}}};
  const allowed=fixture({token});
  enable(allowed);
  await allowed.call('open');
  await allowed.call('publish',{revision,spec_sha256,lock_sha256});
  assert.equal(allowed.calls.length,2);
  for (const {body} of allowed.calls){
    assert.equal(JSON.parse(body).auth_provider,'keycloak');
    assert.ok(!body.includes('identity'));
  }
});
