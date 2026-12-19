const {test}=require('node:test');
const assert=require('node:assert/strict');
const {externalRepo,verifierCopy}=require('../functions/verifier-copy');
const sha='a'.repeat(40), problem='ak-'+'2'.repeat(24);
const authorized=()=>({github:'scientist',githubId:'17',status:'active'});
const url='https://github.com/external/metric';
function harness(opts={}) {
  const data=new Map(), calls=[], transfers=[];
  function doc(path) {
    return {path,collection:name=>({doc:id=>doc(path+'/'+name+'/'+id)}),
      get:async()=>({exists:data.has(path),data:()=>structuredClone(data.get(path))})};
  }
  const db={collection:name=>({doc:id=>doc(name+'/'+id)}),runTransaction:async fn=>fn({
    get:ref=>ref.get(),set:(r,v)=>data.set(r.path,structuredClone(v)),
    update:(r,v)=>data.set(r.path,{...data.get(r.path),...structuredClone(v)})})};
  data.set('problemBank/'+problem,{category:'method',...opts.problem});
  const fail=status=>{throw Object.assign(Error('error'),{status});};
  let repo=opts.collision, head=null, enabled=true, failures=opts.failures||0;
  const sourceApi=async(path,key)=>{
    if(opts.private)assert.equal(key,'readSecret');
    if(path==='/repos/external/metric')return {id:7,full_name:'external/metric',default_branch:'main',size:opts.size||1,visibility:opts.private?'private':'public'};
    if(path.endsWith('/commits/main'))return {sha};
    if(path==='/user')return {id:opts.mismatch?23:17};
    if(path.endsWith('/permission'))return {user:{id:17},permission:opts.sourceRole||'admin'};
    throw Error(path);
  };
  const github=async(method,path,body)=>{
    calls.push({method,path,body});
    if(path.includes('/memberships/'))return {state:'active',role:opts.member?'member':'admin',user:{id:17}};
    if(path==='/orgs/lab')return {members_can_create_private_repositories:false};
    if(path==='/orgs/lab/repos'){repo={id:123,visibility:'private',full_name:'lab/'+body.name,default_branch:'main',description:body.description};return repo;}
    if(path.endsWith('/actions/permissions')){if(method==='PUT')enabled=body.enabled;return {enabled};}
    if(path.includes('/collaborators/'))return {user:{id:17},permission:'admin'};
    if(path.endsWith('/git/ref/heads/main'))return head?{object:{sha:head}}:fail(409);
    if(/\/repos\/lab\//.test(path))return repo||fail(404);
    throw Error(path);
  };
  const runner=verifierCopy({db,org:'lab',error:(code,msg)=>Object.assign(Error(msg),{code}),github,sourceApi,
    token:async()=>'destinationSecret',transfer:async opts=>{
      transfers.push(opts); assert.equal(enabled,false);
      if (failures-->0)throw Error('diagnostic with destinationSecret');
      head=opts.commit;
    }});
  const call=(extra={},editor=true)=>runner({repository:url,problem_id:problem,...extra},()=>editor,authorized);
  return {call,data,calls,transfers};
}
test('copy pins the revision, keeps the repository private, and never runs an upstream action',async()=>{
  const x=harness();
  const result=await x.call(), again=await x.call();
  assert.equal(result.status,'copied');assert.equal(result.commit,sha);assert.deepEqual(again,result);
  assert.equal(x.transfers.length,1);
  assert.equal(x.calls.filter(e=>e.path==='/orgs/lab/repos').length,1);
  assert.equal(x.calls.find(e=>e.path==='/orgs/lab/repos').body.private,true);
  assert.equal(x.calls.some(e=>e.path.includes('dispatch')),false);
  assert.equal(JSON.stringify([...x.data]).includes('destinationSecret'),false);
});
test('known private source belongs to the same authorized GitHub identity and tokens stay transient',async()=>{
  const x=harness({private:true});await x.call({source_token:'readSecret'});
  assert.equal(x.transfers[0].sourceToken,'readSecret');
  assert.equal(JSON.stringify([...x.data]).includes('readSecret'),false);
  for (const o of [{mismatch:true},{sourceRole:'read'}]) {
    const denied=harness({private:true,...o});
    await assert.rejects(denied.call({source_token:'readSecret'}),/administrator/);
    assert.equal(denied.calls.some(r=>r.method==='POST'),false);
  }
});
test('a retry resumes the same destination and sanitized failure includes no credential',async()=>{
  const x=harness({failures:1});
  await assert.rejects(x.call(),/Git could not transfer/);
  assert.equal(x.data.get('problemBank/'+problem).existing_copy.status,'failed');
  assert.equal(JSON.stringify([...x.data]).includes('destinationSecret'),false);
  assert.equal((await x.call()).status,'copied');
  assert.equal(x.calls.filter(e=>e.path==='/orgs/lab/repos').length,1);
});
test('the import refuses collisions, missing rights, inactive problems and oversized or malformed inputs',async()=>{
  const occupied=harness({collision:{id:55,visibility:'private',description:'unrelated'}});
  await assert.rejects(occupied.call(),/occupied/);assert.equal(occupied.transfers.length,0);
  assert.equal(occupied.calls.some(c=>c.method!=='GET'),false);
  const member=harness({member:true});await assert.rejects(member.call(),/create private/);
  await assert.rejects(harness().call({},false),/problem submitter/);
  await assert.rejects(harness({problem:{archived:true}}).call(),/active Method/);
  await assert.rejects(harness({size:500000}).call(),/limit/);
  await assert.rejects(harness().call({expected_ref:'..'}),/revision/);
  for(const link of ['https://github.com/lab/repo','https://other.example/a/b','https://secret@github.com/a/b','https://github.com/a/b?token=x'])
    assert.equal(externalRepo(link,'lab'),null);
});
