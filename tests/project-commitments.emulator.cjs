// With the Firestore emulator only, on a fresh demo-bold-os database.
const assert = require('node:assert/strict');
const host = process.env.FIRESTORE_EMULATOR_HOST, project = process.env.GCLOUD_PROJECT;
if (!/^127\.0\.0\.1:\d+$/.test(host || '') || project !== 'demo-bold-os') throw Error('Use the local demo-bold-os Firestore emulator.');
process.env.FUNCTIONS_EMULATOR = 'true'; // Slack goes to the emulator outbox.
process.env.SLACK_BOT_TOKEN = 'outbox';
const {projectWorkspace, projectInvite, requestToJoin, decideJoinRequest} = require('../functions/index');
const admin = require('../functions/node_modules/firebase-admin');
const db = admin.firestore();
const owner = 'owner@example.invalid', joiner = 'joiner@example.invalid', outsider = 'other@example.invalid';
const answer = {roles:['Advisor','Supervisor'], hoursPerWeek:0.5};
const pid = 'card-commitment-' + Date.now(), ws = db.doc('projectWorkspaces/' + pid);
const own = who => ws.collection('commitments').doc(who);
function token(email) {
  return {email, name: email.split('@')[0], firebase: {sign_in_provider:'oidc.slack', identities:{'oidc.slack':[email]}}};
}
const call = (fn, who, data) => fn.run({auth:{uid:who,token:token(who)},data});
const workspace = (action, who, data) => call(projectWorkspace, who, {action, id:pid, ...data});
const invites = (action, who, data) => call(projectInvite, who, {action, id:pid, ...data});
async function client(method, who) {
  const b = x => Buffer.from(JSON.stringify(x)).toString('base64url');
  const jwt = b({alg:'none',typ:'JWT'})+'.'+b({...token(who),sub:who,aud:project,iss:'https://securetoken.google.com/'+project,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+3600})+'.';
  const res = await fetch('http://'+host+'/v1/projects/'+project+'/databases/(default)/documents/'+own(owner).path,
    {method,headers:{Authorization:'Bearer '+jwt}});
  return res.status;
}
(async()=>{
  await Promise.all([
    db.doc('projects/'+pid).set({title:'Example project',submittedBy:{email:owner},authorEmails:[]}),
    ws.set({members:[owner],joined:[],noDocs:true}),
    db.doc('roles/pis').set({emails:[]}),db.doc('roles/admins').set({emails:[]}),
    db.doc('members/'+owner).set({category:'internal'}),db.doc('members/'+joiner).set({category:'internal'}),
  ]);
  assert.equal((await own(owner).get()).exists,false);
  await assert.rejects(workspace('join',joiner),{code:'invalid-argument'});
  assert.deepEqual((await ws.get()).data().joined,[]);
  await workspace('setCommitment',owner,{commitment:answer});
  await assert.rejects(workspace('setCommitment',joiner,{commitment:answer}),{code:'permission-denied'});
  assert.equal(await client('GET',owner),200);
  assert.equal(await client('GET',outsider),403);
  assert.equal(await client('DELETE',owner),403);
  await workspace('join',joiner,{commitment:{roles:['Leader'],hoursPerWeek:6}});
  // Someone else's: an editor may, a member who isn't one may not, and only for a member.
  await workspace('setCommitment',owner,{commitment:answer,email:joiner});
  await assert.rejects(workspace('setCommitment',joiner,{commitment:answer,email:owner}),{code:'permission-denied'});
  await assert.rejects(workspace('setCommitment',owner,{commitment:answer,email:'nobody@example.com'}),{code:'permission-denied'});
  await workspace('setCommitment',joiner,{commitment:{roles:['Advisor'],hoursPerWeek:1.25}});
  assert.equal((await own(joiner).get()).data().hoursPerWeek,1.25);
  assert.deepEqual((await own(owner).get()).data(),answer);
  await workspace('leave',joiner);
  assert.equal((await own(joiner).get()).exists,false);
  await assert.rejects(invites('ask',joiner),{code:'invalid-argument'});
  const ask = await invites('ask',joiner,{commitment:answer});
  await invites('admit',owner,{invite:ask.id});
  assert.deepEqual((await own(joiner).get()).data(),answer);
  await workspace('leave',joiner);
  const legacy = await db.collection('projectInvites').add({status:'asked',pid,cardId:pid,email:joiner,by:joiner,title:'Example',at:1});
  assert.equal((await invites('admit',owner,{invite:legacy.id})).status,'open');
  assert.equal((await own(joiner).get()).exists,false);
  await assert.rejects(invites('accept',joiner,{invite:legacy.id}),{code:'invalid-argument'});
  await invites('accept',joiner,{invite:legacy.id,commitment:answer});
  assert.deepEqual((await own(joiner).get()).data(),answer);
  const applicant = 'applicant@example.invalid';
  const col = db.collection('projectInvites');
  const invited = await col.add({email:applicant, pid, cardId:pid, status:'open', by:owner, title:'Invited project'});
  const other = await col.add({email:applicant, pid:'card-other', cardId:'card-other', status:'open', by:owner, title:'Other project'});
  await db.doc('people/UOWNER').set({name:'Owner',email:owner});
  const application = {name:'Applicant', email:applicant, role:'Collaborator', interests:'Learning', institution:'Example',
    invitedBy:'UOWNER', invite:invited.id};
  await assert.rejects(requestToJoin.run({data:application}),{code:'invalid-argument'});
  await requestToJoin.run({data:{...application,commitment:answer}});
  const requests = await db.collection('joinRequests').where('email','==',applicant).where('status','==','open').get();
  assert.equal(requests.size,1);
  await call(decideJoinRequest,owner,{accept:true,id:requests.docs[0].id});
  assert.deepEqual((await own(applicant).get()).data(),answer);
  assert.equal((await invited.get()).data().status,'accepted');
  assert.equal((await other.get()).data().status,'open');
  // Following, without joining: whoever sees projects (a BOLD-associate does, but can't join straight away).
  const followers = async () => (await ws.get()).data().followers || [];
  await db.doc('projects/'+pid).update({slackChannel:'#example'});
  await assert.rejects(workspace('follow',owner),{code:'already-exists'});
  await assert.rejects(workspace('follow',outsider),{code:'permission-denied'});
  await db.doc('members/'+outsider).set({category:'associate'});
  const followed = await workspace('follow',outsider);
  assert.deepEqual(await followers(),[outsider]);
  assert.equal('slack' in followed,false,'not brought into its channel');
  assert.equal((await ws.get()).data().members.includes(outsider),false);
  await workspace('unfollow',outsider);
  assert.deepEqual(await followers(),[]);
  await db.doc('members/'+outsider).set({category:'internal'});
  assert.ok('slack' in await workspace('follow',outsider));
  assert.equal('slack' in await workspace('follow',outsider,{slack:false}),false);
  await db.doc('projects/'+pid).update({slackChannel:''});
  await workspace('join',outsider,{commitment:answer});
  assert.deepEqual(await followers(),[],'joining ends following');
  const bare = 'card-bare-'+Date.now();
  await db.doc('projects/'+bare).set({title:'Not set up',submittedBy:{email:owner},authorEmails:[]});
  await assert.rejects(call(projectWorkspace,outsider,{action:'follow',id:bare}),{code:'failed-precondition'});
  assert.equal((await db.doc('projectWorkspaces/'+bare).get()).exists,false);
  console.log('Passed following, commitment reads, write permissions, self-edits, joins, departures, requests and invitations.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>admin.app().delete());
