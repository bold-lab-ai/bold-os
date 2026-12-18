// Adapted from Shashank Reddy (@shshnkreddy), BOLD OS PR #73, be215c7.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {library} = require('../functions/project-library');
class HttpsError extends Error {
  constructor(code,message){ super(message); this.code=code; }
}

function setup(){
  const state={members:['member'],title:'Example',notesId:'managed',notesUrl:'https://docs.google.com/doc'};
  const rows=new Map([['projectWorkspaces/p',state],['projects/card',{projectId:'p'}]]);
  let seq=0;
  const logs=[];
  const doc=path=>({id:path.split("/").pop(),path,collection:name=>collection(path+'/'+name),get:async()=>({data:()=>rows.get(path)})});
  function collection(path,filter=()=>true,fields){
    return {path,doc:(id='id'+(++seq))=>doc(path+'/'+id),
      select:(...keys)=>collection(path,filter,keys),
      where:(k,op,v)=>collection(path,d=>d[k]===v),limit(){return this;},orderBy(){return this;},
      add:async data=>logs.push(data),
      get:async()=>{
        const docs=[];
        for (const [k,d] of rows) if (k.slice(0,k.lastIndexOf('/'))===path && filter(d)){
          docs.push({id:k.split('/').pop(),data:()=>fields?Object.fromEntries(fields.filter(f=>f in d).map(f=>[f,d[f]])):d});
        }
        return {docs,empty:!docs.length};
      }};
  }
  const db={collection,collectionGroup:collection,runTransaction:fn=>fn({get:r=>r.get(),set:(r,data)=>rows.set(r.path,data),delete:r=>rows.delete(r.path)}),
    recursiveDelete:async r=>{ for (const k of rows.keys()) if (k.startsWith(r.path+'/')) rows.delete(k); }};
  const google={read:async i=>'Text of '+i.driveId,create:async()=>({id:'newFile',webViewLink:'https://docs.google.com/new'})};
  const handler=library({db,drive:google,HttpsError,readProjectCard:id=>doc('projects/'+id).get()});
  const run=(args,email='member')=>handler(email,{project:'p',...args});
  return {db,google,state,handler,run,logs};
}

test('membership gates every operation, including after a member leaves',async()=>{
  const {run,state,google}=setup();
  const page=await run({action:'save',kind:'page',title:'Draft',body:'Private'});
  google.read=google.create=()=>assert.fail('Google access before membership check');
  state.members=[];
  for (const action of ['list','read','history','save','remove']){
    await assert.rejects(run({...page,action}),{code:'permission-denied'});
  }
  await assert.rejects(run({action:'read',id:'notes'}),{code:'permission-denied'});
  state.members=['new'];
  assert.equal((await run({action:'read',id:page.id},'new')).body,'Private');
});
test('versioned pages prevent lost edits and non-empty folders cannot be removed or moved into themselves',async()=>{
  const {run}=setup();
  const folder=await run({action:'save',kind:'folder',title:'Results'});
  const page=await run({action:'save',kind:'page',title:'Notes',body:'First',parent:folder.id});
  const update={...page,action:'save',body:'Second'};
  const second=await run(update);
  await assert.rejects(run(update),{code:'failed-precondition'});
  assert.equal((await run({action:'read',id:page.id,version:1})).body,'First');
  assert.equal((await run({action:'history',id:page.id})).versions.length,2);
  await assert.rejects(run({...folder,action:'remove'}),{code:'failed-precondition'});
  await assert.rejects(run({...folder,action:'save',parent:folder.id}),{code:'invalid-argument'});
  await run({...second,action:'remove'});
  await run({...folder,action:'remove'});
  await assert.rejects(run({action:'read',id:page.id}),{code:'not-found'});
});
test('no Drive creation, meeting links survive and reading list stays versioned',async()=>{
  const {run,google}=setup();
  google.create=()=>assert.fail('unexpected Drive change');
  await assert.rejects(run({action:'createExperiments'}));
  await assert.rejects(run({action:'save',kind:'doc',title:'x'}));
  const {items}=await run({action:'list'});
  assert.ok(items.some(i=>i.id==='notes'&&i.url));
  assert.ok(!items.some(i=>i.id==='experiments-doc'));
  await run({action:'save',id:'reading-list',title:'Reading list',kind:'page',body:'Example',version:0});
  assert.equal((await run({action:'read',id:'reading-list'})).body,'Example');
});
