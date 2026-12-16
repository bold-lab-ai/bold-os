'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const factory=require('../functions/pan-projects');
function harness({kind='normal',members=[],joined=[],authors=[],profiles={}}={}){
 const owner='lead@example.test';
 const data=new Map([
  ['projects/target',{title:'Legacy project',submittedBy:{email:owner},authorEmails:authors,slackChannel:'#'+(kind==='pan'?'pan-':'proj-')+'legacy',projectKind:kind}],
  ['projectWorkspaces/target',{members:[owner,...members],joined,slackChannelId:'C-original'}],
  ['members/'+owner,{}],...Object.entries(profiles).map(([email,p])=>['members/'+email,p])
 ]);
 const snap=(id,value)=>({id,exists:value!==undefined,data:()=>value});
 const db={collection:name=>({
  doc:id=>({get:async()=>snap(id,data.get(name+'/'+id))}),
  where:(field,op,value)=>({get:async()=>{
   const docs=[...data].filter(([path,d])=>path.startsWith(name+'/')&&Array.isArray(d[field])&&d[field].includes(value)).map(([path,d])=>snap(path.slice(name.length+1),d));
   return {docs,empty:!docs.length};
  }})
 })};
 const calls=[];
 const api=factory({db,error:(code,message)=>Object.assign(new Error(message),{code}),signedIn:()=>owner,access:async()=>{},requireSees:async()=>{},canEdit:async()=>true,canSeePeople:async()=>true,
  projectMembers:(c,j)=>[...new Set([c.submittedBy.email,...c.authorEmails||[],...j||[]])],
  resolve:async()=>undefined,exempt:async()=>[],slack:async(method)=>{calls.push(method);return {ok:true,channel:{name:(kind==='pan'?'pan-':'proj-')+'legacy',is_private:true}};}
 });
 return {data,calls,preview:(extra={})=>api.call({data:{action:'preview',operation:'update',id:'target',kind:'pan',...extra}})};
}
test('conversion preserves existing explicit workspace members without registration and never adds unregistered authors',async()=>{
 const retained='existing@example.test',unregistered='author@example.test',disabled='disabled@example.test',deactivated='deactivated@example.test',active='active@example.test';
 const h=harness({members:[retained,disabled,deactivated,active],joined:[retained,disabled,deactivated,active],authors:[retained,unregistered],profiles:{[disabled]:{disabled:true},[deactivated]:{deactivated:true},[active]:{}}});
 const before=JSON.stringify([...h.data]);
 const plan=await h.preview();
 assert.deepEqual(plan.explicit,[active,retained,'lead@example.test'].sort());
 assert.deepEqual(plan.members,plan.explicit);
 assert.deepEqual(plan.remove,[deactivated,disabled].sort());
 assert.deepEqual(plan.add,[]);
 assert.equal(plan.channelId,'C-original');assert.equal(plan.name,'pan-legacy');
 assert.equal(plan.sources[retained][0],'explicit');
 assert.equal(JSON.stringify([...h.data]),before,'preview changes no project or membership data');
 assert.deepEqual(h.calls,['conversations.info'],'preview never invites or removes anyone');
});
test('legacy explicit members survive later pan renames and reverse conversion',async()=>{
 const retained='existing@example.test';
 const h=harness({kind:'pan',members:[retained],joined:[retained]});
 for(const kind of ['pan','normal']){
  const plan=await h.preview({kind});
  assert.ok(plan.explicit.includes(retained));assert.deepEqual(plan.remove,[]);assert.deepEqual(plan.add,[]);
 }
});
test('missing registration cannot grant access through a linked project',async()=>{
 const external='unregistered@example.test';
 const h=harness();
 h.data.set('projects/source',{title:'Linked',submittedBy:{email:'lead@example.test'},authorEmails:[external]});
 h.data.set('projectWorkspaces/source',{joined:[external],members:[external]});
 const plan=await h.preview({linkedProjectIds:['source']});
 assert.equal(plan.members.includes(external),false);
 assert.deepEqual(plan.add,[]);
});
test('unregistered inherited members are removed when their link is removed, not retained as explicit',async()=>{
 const inherited='inherited@example.test';
 const h=harness({kind:'pan',members:[inherited]});
 h.data.set('panProjects/target',{links:['source'],explicit:['lead@example.test'],sources:{[inherited]:['source']}});
 const plan=await h.preview({kind:'normal',linkedProjectIds:[]});
 assert.equal(plan.explicit.includes(inherited),false);assert.deepEqual(plan.remove,[inherited]);
});
