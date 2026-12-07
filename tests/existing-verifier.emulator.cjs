// Firestore integration only. Never uses the production database or dispatches to GitHub.
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
if (process.env.GCLOUD_PROJECT !== 'demo-bold-os' || !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||'')) throw Error('Use the local demo emulator.');
const admin=require('../functions/node_modules/firebase-admin');
admin.initializeApp({projectId:'demo-bold-os'});
const db=admin.firestore();
const {existingVerifier}=require('../functions/existing-verifier');
(async()=>{
  const problem='ak-'+randomBytes(12).toString('hex');
  const ref=db.doc('problemBank/'+problem);
  await ref.set({category:'method',createdBy:'sample',stage:'open'});
  let dispatches=0;
  const github=async(method,path)=>{
    if(method==='POST'){dispatches++;return {workflow_run_id:123};}
    if(path.endsWith('/permission'))return {user:{id:7},permission:'write'};
    if(path.endsWith('/example'))return {full_name:'bold-lab-ai/example',visibility:'private',default_branch:'main'};
    if(path.endsWith('/commits/main'))return {sha:'a'.repeat(40)};
    if(path.endsWith('/verifier-smoke.yml'))return {id:5,state:'active',path:'.github/workflows/verifier-smoke.yml'};
    throw Error(path);
  };
  const go=existingVerifier({db,github,org:'bold-lab-ai',error:(_,msg)=>Error(msg)});
  const input={action:'start',problem_id:problem,repository:'https://github.com/bold-lab-ai/example'};
  const actor=async()=>({githubId:'7',github:'member'});
  await Promise.all([go(input,()=>true,actor),go(input,()=>true,actor)]);
  assert.equal(dispatches,1);
  const saved=(await ref.get()).data(), attempts=await ref.collection('verifierSamples').get();
  assert.equal(saved.stage,'open');
  assert.equal(saved.existing_sample.status,'queued');
  assert.equal(attempts.size,1);
  assert.deepEqual(attempts.docs[0].data(),saved.existing_sample);
  const endpoint='http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/projects/demo-bold-os/databases/(default)/documents/'+attempts.docs[0].ref.path;
  assert.equal((await fetch(endpoint)).status,403);
  assert.equal((await fetch(endpoint,{method:'PATCH',headers:{'Content-Type':'application/json'},body:'{"fields":{}}'})).status,403);
  console.log('Concurrent submission, stored attempt, unchanged release stage and client access rules passed.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.terminate());
