'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto');
if(process.env.GCLOUD_PROJECT!=='demo-bold-os'||!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||''))throw Error('Use demo-bold-os emulators.');
const admin=require('../functions/node_modules/firebase-admin');admin.initializeApp({projectId:'demo-bold-os'});const db=admin.firestore();
const endpoint='http://127.0.0.1:5001/demo-bold-os/europe-west2/',uid='local-e2e-'+Date.now()+'-'+crypto.randomBytes(3).toString('hex'),id='card-'+uid,source=id+'-source';
const by='pi@example.com',problem='ak-'+crypto.randomBytes(12).toString('hex');
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function jwt(email){const now=Math.floor(Date.now()/1000);return b64({alg:'none',typ:'JWT'})+'.'+b64({aud:'demo-bold-os',iss:'https://securetoken.google.com/demo-bold-os',sub:'pan-e2e-'+email,user_id:'pan-e2e-'+email,email,name:'Local test',iat:now,exp:now+3600,firebase:{identities:{'oidc.slack':[email]},sign_in_provider:'oidc.slack'}})+'.';}
async function call(a,email=by,status=200){const r=await fetch(endpoint+'panProjects',{method:'POST',headers:{'Content-Type':'application/json',...(email?{Authorization:'Bearer '+jwt(email)}:{})},body:JSON.stringify({data:a})});const d=await r.json();if(r.status!==status)throw Object.assign(new Error(JSON.stringify(d)),{httpStatus:r.status,code:d.error?.status});return d.result;}
async function channelCheck(name,fresh){const r=await fetch(endpoint+'projectChannel',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+jwt(by)},body:JSON.stringify({data:{name,mode:'check',fresh}})});const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d.result;}
async function invitation(data,email=by,status=200){const r=await fetch(endpoint+'projectInvite',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+jwt(email)},body:JSON.stringify({data})});const d=await r.json();assert.equal(r.status,status,JSON.stringify(d));return d.result;}
async function rules(path,method,fields){const r=await fetch('http://'+process.env.FIRESTORE_EMULATOR_HOST+'/v1/projects/demo-bold-os/databases/(default)/documents/'+path+(fields?'?'+Object.keys(fields).map(k=>'updateMask.fieldPaths='+k).join('&'):''),{method,headers:{Authorization:'Bearer '+jwt(by),'Content-Type':'application/json'},body:fields?JSON.stringify({fields:Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,{stringValue:v}]))}):undefined});return r.status;}
const key='bold_local_pan_'+crypto.randomBytes(20).toString('hex'),tokenRef=db.doc('apiTokens/'+crypto.createHash('sha256').update(key).digest('hex'));
async function agent(a){const r=await fetch(endpoint+'boldApi/v1/pan_projects',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(a)});const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));assert.equal(JSON.stringify(d).includes('@example.com'),false,'MCP/JSON output never exposes member email addresses');return d;}
async function until(fn){for(let i=0;i<40;i++){if(await fn())return;await new Promise(r=>setTimeout(r,250));}throw Error('Timed out waiting for membership trigger.');}
(async()=>{let channelId;const extra=[];try{
 await call({action:'choices'},null,401);
 await db.doc('projectWorkspaces/'+source).set({cardId:source,title:'Source fixture',noDocs:true,members:[by,'internal@example.com'],joined:[],slackChannel:'#proj-'+source});
 await db.doc('projects/'+source).set({title:'Source fixture',abstractText:'Synthetic source',submittedBy:{email:by},authorEmails:['internal@example.com'],slackChannel:'#proj-'+source,status:'register',setUpDocs:false,announce:false,createdAt:Date.now()});
 await call({action:'preview',operation:'create'},by,400);
 await db.doc('problemBank/'+problem).set({title:'Local pan setup problem',archived:false,builds_benchmark:true});
 assert.equal((await channelCheck('pan-'+uid,false)).exists,false);
 const card={title:'Shared setup test',abstractText:'Synthetic normal and pan setup parity',keywords:['learning'],submittedBy:{email:by},projectKind:'pan',linkedProjectIds:[source],openProblemId:problem,verificationPlan:{mode:'benchmark'},problems:[problem],parents:[],connection:'',proposal:{status:'proposed',more:false},setUpChannel:'#pan-'+uid,setUpDocs:false,setUpSkipped:['docs','meeting','repo','announce'],announce:false};
 const r=await fetch(endpoint+'benchmarkRegistry',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+jwt(by)},body:JSON.stringify({data:{action:'create_project_proposal',project_id:id,card}})});
 const response=await r.json();assert.equal(r.status,200,JSON.stringify(response));
 await until(async()=>{const c=(await db.doc('projects/'+id).get()).data(),s=(await db.doc('panProjects/'+id).get()).data();return c?.proposal?.status==='approved' && c.slackChannel==='#pan-'+uid && s?.channelId && s?.sources?.['internal@example.com'];});
 channelId=(await db.doc('panProjects/'+id).get()).data().channelId;
 const checked=await channelCheck('pan-'+uid,true);assert.equal(checked.exists,true);assert.ok(checked.url.includes(channelId),'fresh checks resolve a channel created after the lookup cache was warmed');
 const stored=(await db.doc('projects/'+id).get()).data();assert.equal(stored.openProblemId,problem);assert.deepEqual(stored.keywords,['learning']);assert.equal(stored.announce,false);assert.equal(stored.setUpDocs,false);
 const p=await call({action:'preview',operation:'update',id,kind:'pan'});
 // A normal channel can be created in another function after panProjects cached Slack's list.
 const newId=id+'-normal',newChannel='C-qa-'+crypto.randomBytes(6).toString('hex'),newName='proj-'+uid+'-normal';
 const freshRefs=['projects/','projectWorkspaces/','panProjects/'].map(p=>db.doc(p+newId));extra.push(...freshRefs,db.doc('slackMockChannels/'+newChannel));
 await freshRefs[1].set({cardId:newId,title:'Fresh normal project',noDocs:true,members:[by],joined:[],slackChannel:'#'+newName});
 await db.doc('slackMockChannels/'+newChannel).set({name:newName,is_private:true,is_member:true,members:['U-bold-os','UTESTPI']});
 await freshRefs[0].set({title:'Fresh normal project',submittedBy:{email:by},slackChannel:'#'+newName,proposal:{status:'approved'},setUpDocs:false,announce:false});
 const convert={id:newId,kind:'pan',operation:'update'},previewNew=await call({action:'preview',...convert});assert.equal(previewNew.channelId,newChannel,'conversion refreshes a miss for a newly created normal channel');
 const convertedNew=await call({action:'apply',...convert,confirmation:previewNew.confirmation});assert.equal(convertedNew.channelId,newChannel);
 for(const x of (await db.collection('panProjectReceipts').where('result.id','==',newId).get()).docs)extra.push(x.ref);
 const pendingId=id+'-pending',pending=db.doc('projects/'+pendingId);extra.push(pending,db.doc('panProjects/'+pendingId),db.doc('projectWorkspaces/'+pendingId));
 await pending.set({title:'Pending QA proposal',submittedBy:{email:by},proposal:{status:'proposed',more:true,gpuHours:20,at:Date.now()},setUpDocs:true,announce:false});
 const pendingInvite=await invitation({action:'invite',id:pendingId,email:'pan@example.com',name:'Pan Person'});extra.push(db.doc('projectInvites/'+pendingInvite.id));
 await invitation({action:'accept',invite:pendingInvite.id},'pan@example.com',400);
 assert.equal((await db.doc('projectWorkspaces/'+pendingId).get()).exists,false,'acceptance cannot set up or join an unapproved project');
 const inv=await invitation({action:'invite',id,email:'pan@example.com',name:'Pan Person'});
 const accepted=await invitation({action:'accept',invite:inv.id},'pan@example.com');
 assert.ok(!accepted.slack?.error,'accepted invitation adds them to the existing pan- channel');
 await until(async()=>((await db.doc('panProjects/'+id).get()).data()?.explicit||[]).includes('pan@example.com'));
 const mock=(await db.doc('slackMockChannels/'+channelId).get()).data();
 assert.ok(mock.members.includes('UTESTPA'),'People invitation used the pan-project channel, not a proj-pan- replacement');assert.equal(mock.is_private,true);assert.equal(mock.name,'pan-'+uid);
 assert.equal(await rules('panProjects/'+id,'GET'),403);assert.equal(await rules('panProjectReceipts/'+p.confirmation,'GET'),403);
 assert.equal(await rules('projects/'+id,'PATCH',{projectKind:'normal'}),403,'clients cannot skip conversion');
 assert.equal(await rules('projects/'+id,'PATCH',{slackChannel:'#pan-unrelated'}),403,'clients cannot rebind a private pan channel');
 assert.equal(await rules('projects/'+id,'PATCH',{title:'Callable test renamed'}),200,'ordinary authorised project edits still work');
 await call({action:'preview',id,operation:'update',kind:'normal'},'internal@example.com',403);
 await tokenRef.set({email:by,name:'Pat PI',label:'Local pan test',prefix:key.slice(0,12),write:true});
 const choices=await agent({action:'choices'});assert.ok(choices.projects.some(p=>p.id===source));
 await agent({action:'preview',id,operation:'update',kind:'pan',linkedProjectIds:[source]});
 await db.doc('projects/'+source).update({authorEmails:['internal@example.com','associate@example.com']});
 await until(async()=>((await db.doc('projectWorkspaces/'+id).get()).data()?.members||[]).includes('associate@example.com'));
 await db.doc('projects/'+source).update({authorEmails:['internal@example.com']});
 await until(async()=>!((await db.doc('projectWorkspaces/'+id).get()).data()?.members||[]).includes('associate@example.com'));
 const back={id,operation:'update',kind:'normal'},bp=await call({action:'preview',...back});assert.ok(bp.remove.includes('internal@example.com'));assert.ok(!bp.remove.includes('pan@example.com'));
 let normal,conflicts=0;
 for(let attempt=0;attempt<5;attempt++){
  await until(async()=>{const s=(await db.doc('panProjects/'+id).get()).data();return !s.busyUntil && !s.resync;});
  const ready=await call({action:'preview',...back});
  try{normal=await call({action:'apply',...back,confirmation:ready.confirmation});break;}
  catch(e){if(!['ABORTED','FAILED_PRECONDITION'].includes(e.code))throw e;conflicts++;assert.equal((await db.doc('projects/'+id).get()).data().projectKind,'pan','conflicting confirmation performs no conversion; user must preview again');}
 }
 assert.ok(normal,'fresh confirmation eventually succeeds after background membership updates settle');
 assert.equal(normal.channelId,channelId);
 assert.equal((await db.doc('slackMockChannels/'+channelId).get()).data().name,'proj-'+uid);
 assert.deepEqual((await db.doc('projectWorkspaces/'+id).get()).data().members,[by,'pan@example.com'].sort());
 console.log('Authenticated callable, People invitations, Firestore rules, agent privacy and linked membership updates passed in demo emulators.');
}catch(e){
 console.error('Membership failure state:',JSON.stringify({pan:(await db.doc('panProjects/'+id).get()).data(),workspace:(await db.doc('projectWorkspaces/'+id).get()).data(),sourceCard:(await db.doc('projects/'+source).get()).data(),sourceWorkspace:(await db.doc('projectWorkspaces/'+source).get()).data()}));throw e;
}finally{
 await Promise.all(extra.map(r=>r.delete()));
 await Promise.all([db.doc('problemBank/'+problem).delete(),db.doc('projectProposalReceipts/'+id).delete(),db.doc('projects/'+id).delete(),db.doc('panProjects/'+id).delete(),db.doc('projectWorkspaces/'+id).delete(),tokenRef.delete()]);
 await Promise.all([db.doc('projects/'+source).delete(),db.doc('projectWorkspaces/'+source).delete(),channelId?db.doc('slackMockChannels/'+channelId).delete():Promise.resolve()]);
 for(const r of (await db.collection('projectInvites').where('pid','==',id).get()).docs)await r.ref.delete();
 for(const r of (await db.collection('panProjectReceipts').where('result.id','==',id).get()).docs)await r.ref.delete();
 await admin.app().delete();
}})().catch(e=>{console.error(e);process.exitCode=1;});
