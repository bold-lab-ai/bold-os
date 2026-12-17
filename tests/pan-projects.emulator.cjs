'use strict';
const assert=require('node:assert/strict');
if(process.env.GCLOUD_PROJECT!=='demo-bold-os' || !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || ''))throw Error('Use the local demo-bold-os emulator.');
const admin=require('../functions/node_modules/firebase-admin');admin.initializeApp({projectId:'demo-bold-os'});const db=admin.firestore();
const factory=require('../functions/pan-projects'),prefix='local-pan-test-'+Date.now(),ids={one:prefix+'-a',two:prefix+'-b',target:prefix+'-c',legacy:prefix+'-legacy'};
const people=['lead@example.test','a@example.test','b@example.test','extra@example.test'];
const channels=new Map(),calls=[];let denyRename=false,failInvite=false,onRename=null;
const error=(code,message)=>Object.assign(new Error(message),{code});
const projectMembers=(c,joined)=>[...new Set([c.submittedBy?.email,...c.authorEmails||[],...joined||[]].filter(Boolean))];
const api=factory({db,error,signedIn:r=>r.email,access:async()=>{},requireSees:async()=>{},canEdit:async(e,c)=>e===c.submittedBy.email,
 arrayUnion:(...values)=>admin.firestore.FieldValue.arrayUnion(...values),canCreate:async e=>e===people[0],canSeePeople:async()=>true,projectMembers,exempt:async()=>[],name:async()=> 'Lead',slackId:async e=>'U-'+e,
 invalidate:()=>{},resolve:async name=>[...channels].find(([,c])=>c.name===name)?.[0],
 slack:async(method,a)=>{
  calls.push({method,...a});
  if(method==='conversations.info')return channels.has(a.channel)?{ok:true,channel:{id:a.channel,...channels.get(a.channel)}}:{ok:false,error:'channel_not_found'};
  if(method==='conversations.create'){const id='C'+channels.size;const c={name:a.name,is_private:a.is_private,members:[]};channels.set(id,c);return {ok:true,channel:{id,...c}};}
  if(method==='conversations.members')return {ok:true,members:channels.get(a.channel).members,response_metadata:{next_cursor:''}};
  if(method==='conversations.rename'){if(denyRename)return {ok:false,error:'not_allowed'};channels.get(a.channel).name=a.name;if(onRename)await onRename();}
  if(method==='conversations.invite'){if(failInvite)return {ok:false,error:'missing_scope'};channels.get(a.channel).members.push(a.users);}
  if(method==='conversations.kick')channels.get(a.channel).members=channels.get(a.channel).members.filter(x=>x!==a.user);
  return {ok:true};
 }});
const call=(data,email=people[0])=>api.call({email,data});
async function apply(data){const p=await call({action:'preview',...data});return call({action:'apply',...data,confirmation:p.confirmation});}
const records=[];
(async()=>{try{
 for(const e of people){const r=db.doc('members/'+e);records.push(r);await r.set({name:e});}
 for(const [id,members] of [[ids.one,[people[0],people[1]]],[ids.two,[people[0],people[1],people[2]]]]){
  for(const [path,data] of [['projects/'+id,{title:id,submittedBy:{email:people[0]},authorEmails:[],slackChannel:'#proj-'+id,abstractText:'Keep',verificationPlan:{mode:'benchmark'},parents:['keep'],createdAt:123}],['projectWorkspaces/'+id,{members,joined:members.slice(1)}]]){const r=db.doc(path);records.push(r);await r.set(data);}
  channels.set('C-'+id,{name:'proj-'+id,is_private:true,members:members.map(e=>'U-'+e)});
 }
 for(const status of ['proposed','declined','withdrawn','approved']){
  const r=db.doc('projects/'+prefix+'-'+status);records.push(r);
  await r.set({title:status,submittedBy:{email:people[0]},proposal:{status}});
 }
 const choices=await call({action:'choices'}),offered=choices.projects.map(p=>p.id);
 assert.ok(offered.includes(prefix+'-approved'));
 assert.ok(offered.includes(ids.one),'registered legacy projects remain available');
 for(const status of ['proposed','declined','withdrawn'])assert.equal(offered.includes(prefix+'-'+status),false,status+' projects are not offered for linking');
 const create={operation:'create',id:ids.target,kind:'pan',title:'Test pan',abstract:'Description',channelName:prefix,linkedProjectIds:[ids.one,ids.two]};
 const beforeCalls=calls.length,p=await call({action:'preview',...create});assert.equal(calls.slice(beforeCalls).some(c=>c.method==='conversations.create'),false,'preview never creates a channel');
 await assert.rejects(call({action:'apply',...create,confirmation:'wrong'}),e=>e.code==='failed-precondition');
 await assert.rejects(call({action:'preview',...create},people[1]),e=>e.code==='permission-denied');
 const result=await call({action:'apply',...create,confirmation:p.confirmation});
 records.push(db.doc('projects/'+ids.target),db.doc('projectWorkspaces/'+ids.target),db.doc('panProjects/'+ids.target));
 assert.deepEqual((await db.doc('projectWorkspaces/'+ids.target).get()).data().members,people.slice(0,3).sort());
 const settled=(await db.doc('panProjects/'+ids.target).get()).data().version,quietCalls=calls.length;
 await api.sync(ids.target);
 assert.equal((await db.doc('panProjects/'+ids.target).get()).data().version,settled,'unchanged membership does not rewrite state after reading Firestore maps');
 assert.equal(calls.slice(quietCalls).some(c=>['conversations.invite','conversations.kick','conversations.rename'].includes(c.method)),false,'unchanged sync performs no Slack mutations');
 await assert.rejects(call({action:'preview',operation:'update',id:ids.target,kind:'pan',linkedProjectIds:[ids.target]}),e=>e.code==='invalid-argument');
 await assert.rejects(call({action:'preview',operation:'update',id:ids.target,kind:'pan',linkedProjectIds:[prefix+'-proposed']}),e=>e.code==='failed-precondition');
 await assert.rejects(call({action:'preview',operation:'update',id:ids.target,kind:'pan',linkedProjectIds:[prefix+'-missing']}),e=>e.code==='not-found');
 onRename=async()=>db.doc('projectWorkspaces/'+ids.target).update({joined:admin.firestore.FieldValue.arrayUnion(people[3])});
 await apply({operation:'update',id:ids.target,kind:'pan',channelName:prefix+'-concurrent'});onRename=null;
 assert.ok((await db.doc('projectWorkspaces/'+ids.target).get()).data().joined.includes(people[3]),'a join accepted during an in-flight change is never overwritten');
 await api.sync(ids.target);assert.ok((await db.doc('panProjects/'+ids.target).get()).data().explicit.includes(people[3]));
 await db.doc('projectWorkspaces/'+ids.target).update({joined:[]});await api.sync(ids.target);
 await apply({operation:'update',id:ids.target,kind:'pan',channelName:prefix});
 await assert.rejects(call({action:'preview',operation:'update',id:ids.target,kind:'pan',explicitMembers:[people[3]]}),e=>e.code==='invalid-argument','explicit additions must use the invitation workflow');
 await db.doc('projectWorkspaces/'+ids.target).update({joined:[people[3]]}); await api.sync(ids.target);
 assert.deepEqual((await db.doc('projectWorkspaces/'+ids.target).get()).data().members,people.slice().sort());
 const n=calls.length;assert.deepEqual(await call({action:'apply',...create,confirmation:p.confirmation}),result);assert.equal(calls.length,n,'lost response retry does not replay Slack');
 const beforeRename=(await db.doc('panProjects/'+ids.target).get()).data();
 const membersBefore=[...channels.get(result.channelId).members];
 const renamed=await apply({operation:'update',id:ids.target,kind:'pan',channelName:prefix+'-renamed'});
 assert.equal(renamed.channelId,result.channelId,'rename retains the original channel ID');
 assert.equal(renamed.channel,'#pan-'+prefix+'-renamed');
 assert.deepEqual((await db.doc('panProjects/'+ids.target).get()).data().links,beforeRename.links);
 assert.deepEqual(channels.get(result.channelId).members,membersBefore,'rename preserves membership');
 channels.set('C-taken',{name:'pan-taken-'+prefix,is_private:true,members:[]});
 await assert.rejects(call({action:'preview',operation:'update',id:ids.target,kind:'pan',channelName:'pan-taken-'+prefix}),e=>e.code==='already-exists');
 await assert.rejects(call({action:'preview',operation:'update',id:ids.target,kind:'pan',channelName:''}),e=>e.code==='invalid-argument');
 await apply({operation:'update',id:ids.target,kind:'pan',channelName:prefix});
 await apply({operation:'update',id:ids.target,kind:'pan',linkedProjectIds:[ids.two]});
 assert.equal((await db.doc('projectWorkspaces/'+ids.target).get()).data().members.includes(people[1]),true,'overlap survives unlink');
 await db.doc('projectWorkspaces/'+ids.target).update({joined:[]}); await api.sync(ids.target);
 assert.equal((await db.doc('projectWorkspaces/'+ids.target).get()).data().members.includes(people[3]),false,'explicit membership follows the existing joined list');
 await db.doc('projectWorkspaces/'+ids.target).update({joined:[people[3]]}); await api.sync(ids.target);
 const normal={operation:'update',id:ids.target,kind:'normal'};
 const preview=await call({action:'preview',...normal});assert.deepEqual(preview.removedProjects,[ids.two]);assert.deepEqual(preview.remove,[people[1],people[2]]);
 assert.deepEqual(preview.names.map(x=>x.email),[people[1],people[2]],'whoever it removes is named, to confirm it with');
 assert.deepEqual((await call({action:'snapshot',id:ids.target})).linked.map(x=>x.title),[ids.two],'its links come with their titles');
 const noChange=(await db.doc('projects/'+ids.target).get()).data();await call({action:'snapshot',id:ids.target});assert.deepEqual((await db.doc('projects/'+ids.target).get()).data(),noChange,'not applying preview cancels without changes');
 denyRename=true;const kicks=calls.filter(c=>c.method==='conversations.kick').length;
 await assert.rejects(call({action:'apply',...normal,confirmation:preview.confirmation}));assert.equal(calls.filter(c=>c.method==='conversations.kick').length,kicks,'rename failure never removes people');
 assert.equal((await db.doc('projects/'+ids.target).get()).data().projectKind,'pan');denyRename=false;
 const back=await apply(normal);assert.equal(back.channelId,result.channelId);assert.equal(back.channel,'#proj-'+prefix);
 assert.deepEqual((await db.doc('projectWorkspaces/'+ids.target).get()).data().members,[people[3],people[0]].sort());
 const convert={operation:'update',id:ids.one,kind:'pan',linkedProjectIds:[]};
 const old=(await db.doc('projects/'+ids.one).get()).data();
 channels.get('C-'+ids.one).members=[]; // Exercise an invitation failure after the successful rename.
 records.push(db.doc('panProjects/'+ids.one));
 failInvite=true;await assert.rejects(apply(convert));failInvite=false;
 const converted=await apply(convert);assert.equal(converted.channelId,'C-'+ids.one,'retry recovers original channel ID after rename succeeded');
 const changed=(await db.doc('projects/'+ids.one).get()).data();for(const k of ['title','abstractText','verificationPlan','parents','createdAt'])assert.deepEqual(changed[k],old[k]);
 records.push(db.doc('panProjects/'+ids.one));
 assert.equal(calls.filter(c=>c.method==='conversations.create').length,1,'conversions never create replacement channels');
 // Existing workspace members may predate registration; conversion must retain them.
 const legacy='legacy@example.test',unregistered='not-a-member@example.test';
 const legacyCard={title:'Legacy',submittedBy:{email:people[0]},authorEmails:[unregistered],slackChannel:'#proj-'+ids.legacy,abstractText:'Keep authors'};
 const legacyMembers=[people[0],legacy].sort();
 for(const [path,data] of [['projects/'+ids.legacy,legacyCard],['projectWorkspaces/'+ids.legacy,{members:legacyMembers,joined:[],slackChannelId:'C-legacy'}]]){
  const ref=db.doc(path);records.push(ref);await ref.set(data);
 }
 records.push(db.doc('panProjects/'+ids.legacy));
 channels.set('C-legacy',{name:'proj-'+ids.legacy,is_private:true,members:legacyMembers.map(e=>'U-'+e)});
 const convertLegacy={operation:'update',id:ids.legacy,kind:'pan',linkedProjectIds:[]};
 const legacyCalls=calls.length,legacyPlan=await call({action:'preview',...convertLegacy});
 assert.deepEqual(legacyPlan.members,legacyMembers);assert.deepEqual(legacyPlan.add,[]);assert.deepEqual(legacyPlan.remove,[]);
 await call({action:'apply',...convertLegacy,confirmation:legacyPlan.confirmation});
 await api.sync(ids.legacy);
 const restored=await apply({operation:'update',id:ids.legacy,kind:'normal'});
 assert.equal(restored.channelId,'C-legacy');
 assert.deepEqual((await db.doc('projectWorkspaces/'+ids.legacy).get()).data().members,legacyMembers);
 assert.deepEqual((await db.doc('projects/'+ids.legacy).get()).data().authorEmails,[unregistered],'historical author metadata is preserved without new access');
 assert.deepEqual(channels.get('C-legacy').members,legacyMembers.map(e=>'U-'+e));
 assert.equal(calls.slice(legacyCalls).some(c=>['conversations.create','conversations.invite','conversations.kick'].includes(c.method)),false,'legacy conversion and sync only rename the existing channel');
 console.log('Pan-project integration passed: creation, union, unlink, cancellation, stale/unauthorised calls, conversion, stable channel identity and safe retries.');
}finally{
 const receipts=await db.collection('panProjectReceipts').where('result.id','in',Object.values(ids)).get();records.push(...receipts.docs.map(x=>x.ref));
 await Promise.all(records.map(r=>r.delete()));await admin.app().delete();
}})().catch(e=>{console.error(e);process.exitCode=1;});
