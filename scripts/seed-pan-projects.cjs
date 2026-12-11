'use strict';
// Add only synthetic local fixtures; never write to a real Firebase project.
if(process.env.GCLOUD_PROJECT!=='demo-bold-os' || !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || ''))throw Error('Use the demo-bold-os Firestore emulator.');
const admin=require('../functions/node_modules/firebase-admin');admin.initializeApp({projectId:'demo-bold-os'});const db=admin.firestore();
(async()=>{
 const problem=db.doc('problemBank/ak-'+ 'd'.repeat(24));
 if(!(await problem.get()).exists)await problem.set({title:'Demo: continual-learning benchmark',archived:false,builds_benchmark:true,objective:'Synthetic problem for testing project registration locally.',createdAt:Date.now()});
 for(const [id,title,joined] of [['pan-demo-a','Continual learning: retention',['internal@example.com','associate@example.com']],['pan-demo-b','Continual learning: transfer',['internal@example.com','pan@example.com']]]){
  const r=db.doc('projects/'+id);if((await r.get()).exists)continue;
  await db.doc('projectWorkspaces/'+id).set({cardId:id,title,noDocs:true,members:['pi@example.com',...joined],joined,slackChannel:'#proj-'+id,slackChannelId:'C-proj-'+id,createdAt:Date.now()});
  await r.set({title,abstractText:'Synthetic continual-learning project for local testing.',submittedBy:{email:'pi@example.com',name:'Pat PI'},authorEmails:[],authors:[],status:'register',slackChannel:'#proj-'+id,setUpDocs:false,announce:false,createdAt:Date.now()});
 }
 console.log('Pan-project demo fixtures are ready. Sign in as Pat PI to link or convert both projects.');await admin.app().delete();
})().catch(e=>{console.error(e);process.exitCode=1;});
