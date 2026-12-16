// Use the demo Auth, Functions and Firestore emulators together. No production credentials.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {FIRESTORE_EMULATOR_HOST:store,FIREBASE_AUTH_EMULATOR_HOST:auth,
  FUNCTIONS_EMULATOR_HOST:host,GCLOUD_PROJECT:project} = process.env;
if (project !== 'demo-bold-os' || ![store,auth,host].every(h=>/^127\.0\.0\.1:\d+$/.test(h||'')))
  throw Error('Use the local demo emulators only.');
const admin = require('../functions/node_modules/firebase-admin');
const app = admin.initializeApp({projectId:project}), db = app.firestore();
const id = crypto.randomBytes(8).toString('hex'), slackId = 'U'+id.toUpperCase(), email = id+'@example.invalid';
const setting = db.doc('settings/problemBankAuth'), person = db.doc('people/'+slackId), member = db.doc('members/'+email);
async function signIn(providerId,sub,account,changes={}){
  const claims = {sub, email, email_verified:true, iss:'https://issuer.invalid',aud:project,...changes};
  const body = {requestUri:'http://localhost:8150',returnSecureToken:true,idToken:account?.idToken,
    postBody:new URLSearchParams({providerId,id_token:JSON.stringify(claims)}).toString()};
  const response = await fetch('http://'+auth+'/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo-key',
    {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data = await response.json();
  if (!response.ok || !data.idToken) throw new Error('Identity refused');
  return data;
}
async function call(name,account,data={},status=200){
  const response = await fetch('http://'+host+'/'+project+'/europe-west2/'+name,{method:'POST',
    headers:{'Content-Type':'application/json',...(account && {Authorization:'Bearer '+account.idToken})},
    body:JSON.stringify({data})});
  assert.equal(response.status,status,name);
  return (await response.json()).result;
}
(async()=>{
  const previous=await setting.get();
  let uid;
  const example=db.doc('problemBank/ak-'+id+'abcd1234');
  try {
    await setting.set({requireKeycloak:false});
    await person.create({slackId,email,name:'Test member'});
    await member.create({category:'internal'});
    await example.create({createdBy:email,title:'Private test problem',createdAt:Date.now()});
    const before=await signIn('oidc.slack',slackId);
    uid=before.localId;
    assert.deepEqual(await call('problemBankAccess',before),{required:false,allowed:true});
    await setting.set({requireKeycloak:true});
    assert.deepEqual(await call('problemBankAccess',null),{required:true,allowed:false});
    assert.deepEqual(await call('problemBankAccess',before),{required:true,allowed:false});
    await call('benchmarkRegistry',before,{action:'list',auth_provider:'keycloak'},403);
    await call('problemTrial',before,{},403);
    await call('problemInterview',before,{},403);
    await assert.rejects(signIn('oidc.keycloak',id,before,{email:'someone@example.invalid'}),/Identity refused/);
    await assert.rejects(signIn('oidc.keycloak',id,before,{email_verified:false}),/Identity refused/);
    const linked=await signIn('oidc.keycloak',id,before);
    assert.equal(linked.localId,uid);
    assert.deepEqual(await call('problemBankAccess',linked),{required:true,allowed:true});
    // A fresh Slack login on the linked account still cannot access the bank.
    const slack=await signIn('oidc.slack',slackId);
    await call('benchmarkRegistry',slack,{action:'list'},403);
    const fallback = await call('contentGraph',slack);
    assert.equal(Object.keys(fallback.things).some(t=>/^(problem|benchmark):/.test(t)),false,'No private graph entries for Slack-only sessions');
    const returning=await signIn('oidc.keycloak',id);
    assert.equal(returning.localId,uid);
    assert.ok(Array.isArray((await call('benchmarkRegistry',returning,{action:'list'})).items));
    await member.update({category:'associate'});
    await call('benchmarkRegistry',returning,{action:'list'},403);
    await assert.rejects(signIn('oidc.keycloak',id),/Identity refused/);
    console.log('Verified account linking, provider separation, roster and membership checks in the demo emulators.');
  } finally {
    if (uid) await admin.auth().deleteUser(uid);
    await example.delete();
    await member.delete();
    await person.delete();
    if (previous.exists) await setting.set(previous.data()); else await setting.delete();
    await app.delete();
  }
})().catch(err=>{ console.error(err); process.exitCode=1; });
