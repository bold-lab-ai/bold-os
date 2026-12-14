const {test} = require('node:test');
const assert = require('node:assert/strict');
const {library} = require('../functions/project-library');
const {drive, docText, slidesText} = require('../functions/workspace-drive');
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
test('only server-created file ids can reach Google, including meeting links',async()=>{
  const {run,state}=setup();
  const a={action:'save',kind:'link',title:'My doc',driveId:'forged'};
  await assert.rejects(run({...a,url:'javascript:bad()'}),{code:'invalid-argument'});
  const link=await run({...a,url:'https://docs.google.com/document/d/other'});
  assert.equal((await run({action:'read',id:link.id})).body,undefined);
  const created=await run({action:'save',kind:'doc',driveId:'forged',title:'New'});
  assert.equal((await run({action:'read',id:created.id,driveId:'forged'})).body,'Text of newFile');
  assert.equal((await run({action:'read',id:'notes'})).body,'Text of managed');
  state.ownNotesUrl='https://docs.google.com/external';
  assert.equal((await run({action:'read',id:'notes'})).body,undefined);
  assert.ok((await run({action:'list'})).items.every(x=>!x.driveId && !x.body));
  await assert.rejects(run({action:'read',id:'other/path'}),{code:'invalid-argument'});
});
test('Docs headings, tables, slide speaker notes and bounded Sheet ranges',async()=>{
  const para=content=>({paragraph:{elements:[{textRun:{content}}]}});
  const title=para('Title\n');
  title.paragraph.paragraphStyle={namedStyleType:'HEADING_1'};
  assert.equal(docText({body:{content:[title,{table:{tableRows:[{tableCells:[{content:[para('cell')]}]}]}}]}}),'# Title\ncell\n');
  const shape=content=>({objectId:content,shape:{text:{textElements:[{textRun:{content}}]}}});
  const notesPage={notesProperties:{speakerNotesObjectId:'notes'},pageElements:[shape('notes'),shape('ignore')]};
  assert.equal(slidesText({slides:[{pageElements:[shape('title')],slideProperties:{notesPage}}]}),'Slide 1\ntitle\nSpeaker notes: notes');
  const g=drive({HttpsError,googleFetch:async(method,url)=>{
    assert.match(url,/values\/A1%3AB2$/);
    return {range:'A1:B2',values:[[1,2]]};
  }});
  const s={kind:'sheet',driveId:'sheet'};
  assert.equal(await g.read(s,'A1:B2'),'A1:B2\n1\t2');
  await assert.rejects(g.read(s,'A1:Z90000'),{code:'invalid-argument'});
});
test('Drive removes former members before granting current members and preserves the owner',async()=>{
  const {db}=setup(), changes=[];
  const g=drive({DRIVE:'drive',googleAddressesFor:async members=>members,googleFetch:async(method,url,body)=>{
    if (method==='GET') return {permissions:[{id:'o',role:'owner'},{id:'old',role:'writer',emailAddress:'former'}]};
    changes.push([method,url,body?.emailAddress]);
  }});
  const ref=db.collection('projectWorkspaces').doc('p');
  await db.runTransaction(tx=>tx.set(ref.collection('private').doc('drive'),{id:'folder'}));
  await g.sync(ref);
  assert.deepEqual(changes,[['DELETE','drive/folder/permissions/old',undefined],['POST','drive/folder/permissions?sendNotificationEmail=false','member']]);
});
test('MCP resolves the canonical project, omits private arguments and emails, and rechecks live membership',async()=>{
  const {db,state,handler,run,logs}=setup();
  const page=await run({action:'save',kind:'page',title:'Draft',body:'Contact private@example.org'});
  const stub=()=>{};
  const api=require('../functions/api')({db,admin:{},logger:console,onCall:stub,onRequest:stub,onSchedule:stub,access:{},secrets:[],
    callables:()=>({projectLibrary:{run:r=>handler(r.auth.token.email,r.data,r.rawRequest===null && r.workspaceWrite===true)}})});
  const ask=async(personal=true)=> (await api._internal.mcp({prefix:'test',email:'member',personal},{
    id:1,jsonrpc:'2.0',method:'tools/call',params:{name:'project_workspace',arguments:{project:'card',item:page.id,action:'remove'}}
  })).result;
  assert.equal(JSON.parse((await ask()).content[0].text).body,'Contact [email]');
  assert.equal(logs[0].args,'{}');
  assert.equal(await ask(false),undefined);
  state.members=[];
  assert.equal((await ask()).isError,true);
  assert.ok(!api.readingTools().some(t=>t.name==='project_workspace'));
});
test('a member removed during a Google read gets no file contents',async()=>{
  const {run,state,google}=setup();
  google.read=async()=>{ state.members=[]; return 'private'; };
  await assert.rejects(run({action:'read',id:'notes'}),{code:'permission-denied'});
});
test('Drive creates a restricted folder and shares it with members only',async()=>{
  const {db}=setup();
  const project=db.collection('projectWorkspaces').doc('p');
  const folder=project.collection('private').doc('drive');
  const ws={get:project.get,collection:()=>({doc:()=>({...folder,create:data=>db.runTransaction(tx=>tx.set(folder,data))})})};
  const writes=[];
  const g=drive({DRIVE:'drive',googleAddressesFor:async m=>m,HttpsError,googleFetch:async(method,url,body)=>{
    if (method==='GET') return {permissions:[]};
    writes.push({url,body});
    return {id:'made'};
  }});
  await g.create(ws,'Example',{kind:'doc',title:'Draft'});
  assert.deepEqual(writes.map(x=>x.body.writersCanShare),[false,undefined,false]);
  assert.equal(writes[1].body.emailAddress,'member');
  assert.deepEqual(writes[2].body.parents,['made']);
  assert.match(writes[2].url,/ignoreDefaultVisibility=true/);
  await assert.rejects(g.create(ws,'Example',{kind:'file',title:'empty.csv'},''),{code:'invalid-argument'});
});
test('a late Drive grant is revoked when the member leaves mid-sync',async()=>{
  const {db,state}=setup();
  const ref=db.collection('projectWorkspaces').doc('p');
  await db.runTransaction(tx=>tx.set(ref.collection('private').doc('drive'),{id:'folder'}));
  let permissions=[];
  const g=drive({DRIVE:'drive',googleAddressesFor:async m=>m,googleFetch:async(method,url,data)=>{
    if (method==='GET') return {permissions};
    if (method==='POST'){
      permissions.push({...data,id:'late'});
      state.members=[];
    } else if (method==='DELETE') permissions=permissions.filter(p=>!url.endsWith('/'+p.id));
  }});
  await g.sync(ref);
  assert.deepEqual(permissions,[]);
});

test('existing projects get the default structure without creating or sharing Drive files on read',async()=>{
  const {run,state,google}=setup();
  state.noDocs=true;
  google.create=()=>assert.fail('Listing must not create documents');
  const {items}=await run({action:'list'});
  assert.deepEqual(items.map(i=>i.title),['Project','Project abstract','Reading list','Meetings','Meeting notes','Meeting slides','Experiments','Experiments']);
  const [project,abstract,reading,meetings,notes,slides,folder,doc]=items;
  assert.equal(abstract.parent,project.id);
  assert.equal(reading.parent,project.id);
  assert.equal(notes.parent,meetings.id);
  assert.equal(slides.parent,meetings.id);
  assert.equal(notes.url,state.notesUrl);
  assert.equal(slides.missing,true);
  assert.equal(folder.kind,'section');
  assert.equal(doc.kind,'doc');
  assert.equal(doc.parent,folder.id);
  const page=await run({action:'save',title:'Round one',kind:'page',body:'Results',parent:folder.id});
  assert.equal(page.parent,'experiments');
  await assert.rejects(run({action:'remove',id:'experiments'}),{code:'invalid-argument'});
  await assert.rejects(run({action:'save',title:'Experiments',kind:'doc',parent:'experiments'}),{code:'invalid-argument'});
});
test('one Experiments Doc per project, including simultaneous setup, retries and MCP reads',async()=>{
  const {run,google}=setup();
  let release, started, creates=0;
  const pending=new Promise(resolve=>{started=resolve;});
  const requested={action:'createExperiments'};
  google.create=async (ref,title,item)=>{
    assert.equal(item.title,'Example — Experiments');
    creates++;
    started();
    return new Promise(resolve=>{release=resolve;});
  };
  await assert.rejects(run(requested,'outside'),{code:'permission-denied'});
  const first=run(requested);
  await pending;
  await assert.rejects(run(requested),{code:'failed-precondition'});
  release({id:'file',webViewLink:'https://docs.google.com/document/d/file'});
  const doc=await first;
  assert.deepEqual(await run(requested),doc);
  assert.equal(creates,1);
  const {items}=await run({action:'list'});
  assert.equal(items.filter(i=>i.id===doc.id).length,1);
  assert.equal(items.find(i=>i.id===doc.id).fixed,true);
  assert.equal((await run({action:'read',id:doc.id})).body,'Text of file');
  await assert.rejects(run({...doc,action:'remove'}),{code:'invalid-argument'});
});
test('failed Experiments setup is retryable and leaves meeting links intact',async()=>{
  const {run,google,state}=setup();
  const create=google.create;
  state.ownDeckUrl='https://docs.google.com/presentation/d/existing';
  google.create=async()=>{throw Error('temporary');};
  await assert.rejects(run({action:'createExperiments'}),{code:'failed-precondition'});
  google.create=create;
  await run({action:'createExperiments'});
  const {items}=await run({action:'list'});
  assert.equal(items.find(i=>i.id==='deck').url,state.ownDeckUrl);
  assert.equal(items.find(i=>i.id==='notes').url,state.notesUrl);
});
test('the abstract reflects the project card and cannot be overwritten from the workspace',async()=>{
  const {run,state,db}=setup();
  state.cardId='card';
  const card=db.collection('projects').doc('card');
  const read=()=>run({action:'read',id:'abstract'});
  await db.runTransaction(tx=>tx.set(card,{projectId:'p',abstractText:'Original'}));
  assert.equal((await read()).body,'Original');
  await db.runTransaction(tx=>tx.set(card,{projectId:'p',abstractText:'Revised'}));
  assert.equal((await read()).body,'Revised');
  await assert.rejects(run({action:'save',kind:'page',id:'abstract',body:'Private'}),{code:'invalid-argument'});
  await db.runTransaction(tx=>tx.set(card,{projectId:'elsewhere',abstractText:'Unrelated'}));
  await assert.rejects(read(),{code:'not-found'});
});
test('the pinned reading list starts empty and supports edits, conflict detection and version history',async()=>{
  const {run}=setup();
  const empty=await run({action:'read',id:'reading-list'});
  assert.equal(empty.body,'');
  const saved=await run({...empty,action:'save',body:'One'});
  await assert.rejects(run({...empty,action:'save',body:'Stale'}),{code:'failed-precondition'});
  await run({...saved,action:'save',body:'Two'});
  assert.equal((await run({action:'read',id:saved.id})).body,'Two');
  assert.equal((await run({action:'read',id:saved.id,version:1})).body,'One');
  assert.equal((await run({action:'list'})).items.filter(i=>i.id===saved.id).length,1);
  await assert.rejects(run({...saved,action:'remove'}),{code:'invalid-argument'});
});

test('pages nest beyond the old limit, accept files, and cannot move below a descendant',async()=>{
  const {run}=setup();
  const save=args=>run({action:'save',...args});
  const section=await save({kind:'section',title:'Research questions'});
  const top=await save({kind:'page',title:'Outline',body:'Start',parent:section.id});
  let parent=top.id;
  for(let n=0;n<50;n++){
    const page=await save({kind:'page',title:'Child '+n,body:'Notes',parent});
    parent=page.id;
  }
  const slides=await save({kind:'slides',title:'Results',parent});
  assert.equal((await run({action:'read',id:slides.id})).parent,parent);
  await assert.rejects(save({...top,body:'Test',parent}),{code:'invalid-argument'});
  await assert.rejects(save({...section,parent}),{code:'invalid-argument'});
  await assert.rejects(run({...top,action:'remove'}),{code:'failed-precondition'});
  const moved=await save({...top,body:'Updated',parent:'meetings'});
  assert.equal(moved.parent,'meetings');
  assert.equal((await run({action:'read',id:parent})).title,'Child 49');
});
test('inline text and private links work on home, sections, reading list and project abstract',async()=>{
  const {run}=setup();
  for (const parent of ['','project','meetings','reading-list','abstract','experiments']){
    const note=await run({action:'save',kind:'text',parent,text:'**Hello**\nPrivate content'});
    assert.equal((await run({action:'read',id:note.id})).text,'**Hello**\nPrivate content');
    assert.equal((await run({action:'list'})).items.find(i=>i.id===note.id).text,undefined);
    const listed=(await run({action:'list',inlineText:true})).items.find(i=>i.id===note.id);
    assert.equal(listed.parent,parent);
    assert.equal(listed.text,'**Hello**\nPrivate content');
    const link={action:'save',kind:'link',url:'https://example.org',title:'Reading',parent};
    await run(link);
    await assert.rejects(run({...link,parent:note.id}),{code:'invalid-argument'});
  }
  for(const parent of ['notes','deck','experiments-doc','missing']){
    await assert.rejects(run({action:'save',kind:'page',parent,title:'Test',body:''}),{code:'invalid-argument'});
  }
});
test('existing reading lists appear under Project and preserve their history',async()=>{
  const {run,db}=setup();
  const ref=db.collection('projectWorkspaces').doc('p').collection('library').doc('reading-list');
  await db.runTransaction(tx=>tx.set(ref,{id:'reading-list',parent:'',kind:'page',title:'Reading list',body:'Old',version:3,fixed:true}));
  const page=await run({action:'read',id:'reading-list'});
  assert.equal(page.parent,'project');
  assert.equal(page.body,'Old');
  const changed=await run({...page,body:'New',action:'save'});
  assert.equal(changed.version,4);
  assert.equal(changed.parent,'project');
  await assert.rejects(run({...changed,body:'Bad',action:'save',parent:'meetings'}),{code:'invalid-argument'});
});

function mcpFixture(){
  const fixture=setup(), {db,handler}=fixture;
  const events=[],stub=()=>{};
  const api=require('../functions/api')({db,admin:{},logger:console,onCall:stub,onRequest:stub,onSchedule:stub,access:{},secrets:[],SITE_URL:'https://example.org/',
    callables:()=>({projectLibrary:{run:r=>handler(r.auth.token.email,r.data,r.rawRequest===null && r.workspaceWrite===true)},projectWorkspace:{run:async r=>{events.push(r.data);return {members:['private@example.org']};}}})});
  async function request(name,args,who={}){
    const response=await api._internal.mcp({prefix:'testing',email:'member',personal:true,write:true,...who},{
      id:1,jsonrpc:'2.0',method:'tools/call',params:{name,arguments:{project:'card',...args}}
    });
    if (response.error) throw Error(response.error.message);
    const result=response.result;
    if (result.isError) throw Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  return {...fixture,events,read:(args,who)=>request('project_workspace',args,who),
    editGoogle:(args,who)=>request('edit_workspace_google_file',args,who),
    write:(args,who)=>request('edit_project_workspace',args,who)};
}
test('personal MCP tools create, find, update, move, restore and remove the same workspace items',async()=>{
  const {read,write,run,logs}=mcpFixture();
  const section=await write({action:'create',kind:'section',title:'Research plan'});
  const page=await write({action:'create',kind:'page',parent:section.id,title:'Plan',body:'Private mail: someone@example.org'});
  assert.match(page.workspace_url,/project.html#id=card&tab=workspace&entry=/);
  const changed=await write({action:'update',item:page.id,version:1,body:'New draft'});
  assert.equal(changed.version,2);
  await assert.rejects(write({action:'update',item:page.id,version:1,body:'Outdated'}),/changed/);
  const moved=await write({action:'move',item:page.id,version:2,parent:'reading-list'});
  assert.equal(moved.parent,'reading-list');
  const matches=await read({parent:'reading-list',query:'plan'});
  assert.deepEqual(matches.items.map(i=>i.id),[page.id]);
  assert.equal((await read({item:page.id,history:true})).versions.length,3);
  assert.equal((await read({item:page.id,version:1})).body,'Private mail: [email]');
  const restored=await write({action:'restore',item:page.id,version:3,restore_version:1});
  assert.equal(restored.version,4);
  assert.equal(restored.parent,'reading-list');
  assert.equal((await run({action:'read',id:page.id})).body,'Private mail: someone@example.org');
  const note=await write({action:'create',kind:'text',parent:page.id,text:'A shared note'});
  assert.equal((await read({query:'shared'})).items[0].id,note.id);
  await assert.rejects(write({action:'remove',item:page.id,version:4,confirmed:true}),/Move the items/);
  await assert.rejects(write({action:'remove',item:note.id,version:1}),/Confirm/);
  assert.equal((await write({action:'remove',item:note.id,version:1,confirmed:true})).removed,true);
  assert.ok(logs.every(log=>log.args==='{}'));
});
test('MCP workspace writes require both a personal approved write token and live membership',async()=>{
  const {read,write,state,events}=mcpFixture();
  const args={action:'create',kind:'page',title:'New page'};
  await assert.rejects(write(args,{write:false}),/only read/);
  await assert.rejects(write(args,{personal:false}),/Unknown tool/);
  await assert.rejects(write(args,{email:'other'}),/Only project members/);
  assert.equal((await read({query:'New page'})).items.length,0);
  state.members=[];
  await assert.rejects(write({action:'set_up_project',confirmed:true}),/Only project members/);
  assert.equal(events.length,0);
});
test('MCP file actions use managed ids, ask before Drive effects and preserve private arguments',async()=>{
  const {read,write,events,google,logs}=mcpFixture();
  const files=[];
  google.create=async(ref,title,item,base64)=>{
    files.push([item.kind,base64]);
    return {id:'managed'+files.length,webViewLink:'https://example.org/files/'+files.length};
  };
  for(const kind of ['doc','slides','sheet','file']){
    const args={action:'create',kind,title:'Data',parent:'experiments',base64:kind==='file'?'SGk=':undefined};
    await assert.rejects(write(args),/Confirm/);
    const f=await write({...args,confirmed:true});
    assert.equal((await read({item:f.id})).body,'Text of managed'+files.length);
  }
  assert.deepEqual(files[3],['file','SGk=']);
  assert.equal((await write({action:'create_experiments',confirmed:true})).id,'experiments-doc');
  const link=await write({action:'create',kind:'link',title:'Original',url:'https://example.org/source'});
  assert.equal((await write({action:'update',item:link.id,version:1,url:'https://example.org/second'})).url,'https://example.org/second');
  const response=await write({action:'link_meeting_files',notes:'https://example.org/notes',confirmed:true});
  assert.equal(response.members,undefined);
  await write({action:'set_up_project',confirmed:true});
  assert.deepEqual(events.map(e=>e.action),['links','setUp']);
  assert.ok(logs.every(log=>log.args==='{}'));
});

function editorFixture(){
  const f=mcpFixture(), posts=[];
  const doc={revisionId:'revision-1',tabs:[{tabId:'first',title:'Overview',childTabs:[{tabId:'second',title:'Results'}]}]};
  const speaker={objectId:'notes-1',shape:{text:{textElements:[{textRun:{content:'Previous notes\n'}}]}}};
  const deck={revisionId:'revision-1',pageSize:{width:{magnitude:9144000,unit:'EMU'},height:{magnitude:5143500,unit:'EMU'}},
    slides:[{objectId:'slide-1',slideProperties:{notesPage:{notesProperties:{speakerNotesObjectId:'notes-1'},pageElements:[speaker]}}},
      {objectId:'slide-2',slideProperties:{notesPage:{notesProperties:{speakerNotesObjectId:'notes-2'}}}}]};
  f.state.deckUrl='https://docs.google.com/presentation/d/deck';
  f.state.deckId='deck';
  const hooks={};
  const editors=drive({HttpsError,googleFetch:async(method,url,body)=>{
    if (method==='GET'){
      hooks.onRead?.();
      return url.includes('slides.googleapis.com') ? deck : doc;
    }
    posts.push({method,url,body});
    if (hooks.error) throw hooks.error;
    return {replies:[{replaceAllText:{occurrencesChanged:2}}]};
  }});
  Object.assign(f.google,{edit:editors.edit,read:editors.read});
  return {...f,doc,deck,posts,hooks};
}
test('MCP Doc edits preview by default and write only to the selected tab of the original file',async()=>{
  const {read,editGoogle,posts,logs,doc}=editorFixture();
  const {google_revision,tabs}=await read({item:'notes'});
  assert.deepEqual(tabs.map(t=>t.tab_id),['first','second']);
  const args={item:'notes',google_revision,operation:'append_text',text:'\nResults for private@example.org'};
  await assert.rejects(editGoogle(args),/Choose a tab_id/);
  args.tab_id='second';
  const draft=await editGoogle({...args,confirmed:'true'});
  assert.equal(draft.applied,false);
  assert.equal(draft.preview.tab_title,'Results');
  assert.equal(draft.preview.text,'\nResults for [email]');
  assert.equal(posts.length,0);
  const result=await editGoogle({...args,confirmed:true,driveId:'other',requests:[{deleteObject:{}}]});
  assert.equal(result.applied,true);
  assert.deepEqual(posts[0],{method:'POST',url:'https://docs.googleapis.com/v1/documents/managed:batchUpdate',
    body:{writeControl:{requiredRevisionId:doc.revisionId},requests:[{insertText:{endOfSegmentLocation:{tabId:'second'},text:args.text}}]}});
  const replaced=await editGoogle({...args,confirmed:true,operation:'replace_text',find:'a.b',text:'Revised'});
  assert.equal(replaced.replacements,2);
  assert.deepEqual(posts[1].body.requests,[{replaceAllText:{tabsCriteria:{tabIds:['second']},containsText:{text:'a.b',matchCase:true},replaceText:'Revised'}}]);
  assert.ok(logs.some(log=>log.tool==='edit_workspace_google_file'));
  assert.ok(logs.every(log=>log.args==='{}'));
});
test('Google edits require personal write approval, current membership and a managed Doc or deck',async()=>{
  const {run,read,editGoogle,write,posts,state,hooks}=editorFixture();
  const {google_revision}=await read({item:'notes'});
  const args={item:'notes',google_revision,operation:'append_text',tab_id:'first',text:'X',confirmed:true};
  await assert.rejects(run({...args,action:'editGoogle',id:'notes',workspaceWrite:true}),{code:'permission-denied'});
  await assert.rejects(editGoogle(args,{write:false}),/only read/);
  await assert.rejects(editGoogle(args,{personal:false}),/Unknown tool/);
  await assert.rejects(editGoogle(args,{email:'other'}),/Only project members/);
  const link=await write({action:'create',kind:'link',title:'External',url:'https://docs.google.com/document/d/external'});
  const sheet=await write({action:'create',kind:'sheet',title:'Data',confirmed:true});
  for (const item of [link.id,sheet.id,'managed','experiments-doc'])
    await assert.rejects(editGoogle({...args,item}),/managed by this project/);
  hooks.onRead=()=>{state.ownNotesUrl='https://docs.google.com/doc';};
  await assert.rejects(editGoogle(args),/workspace file changed/);
  await assert.rejects(editGoogle(args),/managed by this project/);
  delete state.ownNotesUrl;
  hooks.onRead=()=>{state.members=[];};
  await assert.rejects(editGoogle(args),/Only project members/);
  assert.equal(posts.length,0);
});
test('revision guard rejects changed or swapped files and never retries a rejected Google write',async()=>{
  const {read,editGoogle,doc,hooks,posts,write}=editorFixture();
  const {id}=await write({action:'create',kind:'doc',title:'Design',confirmed:true});
  const {google_revision}=await read({item:id});
  const args={item:id,google_revision,operation:'append_text',tab_id:'first',text:'X',confirmed:true};
  await assert.rejects(editGoogle({...args,item:'notes'}),/file changed/);
  await assert.rejects(editGoogle({...args,google_revision:undefined}),/Read this file/);
  await assert.rejects(editGoogle({...args,operation:'batchUpdate'}),/unavailable/);
  await assert.rejects(editGoogle({...args,text:{foo:1}}),/plain text/);
  doc.revisionId='next';
  await assert.rejects(editGoogle(args),/file changed/);
  assert.equal(posts.length,0);
  hooks.error=Object.assign(Error('sensitive text'),{status:400});
  await assert.rejects(editGoogle({...args,google_revision:(await read({item:id})).google_revision}),/Google rejected/);
  assert.equal(posts.length,1);
  assert.equal(posts[0].body.writeControl.requiredRevisionId,'next');
});
test('Slides writes scope replacements and speaker notes to one slide, and add slides in a single batch',async()=>{
  const {read,editGoogle,posts,deck}=editorFixture();
  const {google_revision,slides}=await read({item:'deck'});
  assert.deepEqual(slides,[{slide_id:'slide-1',number:1},{slide_id:'slide-2',number:2}]);
  const args={item:'deck',google_revision,operation:'replace_text',find:'Draft',text:'Final',confirmed:true};
  await assert.rejects(editGoogle({...args,slide_id:'notes-1'}),/Choose a slide_id/);
  await editGoogle({...args,slide_id:'slide-2'});
  assert.deepEqual(posts[0].body.requests,[{replaceAllText:{containsText:{text:'Draft',matchCase:true},replaceText:'Final',pageObjectIds:['slide-2']}}]);
  const notes={...args,operation:'set_speaker_notes',find:undefined,slide_id:'slide-1'};
  await editGoogle(notes);
  assert.deepEqual(posts[1].body.requests,[{deleteText:{objectId:'notes-1',textRange:{type:'ALL'}}},{insertText:{objectId:'notes-1',insertionIndex:0,text:'Final'}}]);
  await editGoogle({...notes,slide_id:'slide-2'});
  assert.deepEqual(posts[2].body.requests,[{insertText:{objectId:'notes-2',insertionIndex:0,text:'Final'}}]);
  await editGoogle({...notes,text:''});
  assert.equal(posts[3].body.requests.length,1);
  const added=await editGoogle({...notes,operation:'add_slide',title:'Week 2',slide_id:undefined});
  const requests=posts[4].body.requests;
  assert.equal(requests[0].createSlide.objectId,added.slide_id);
  assert.deepEqual(requests.filter(r=>r.insertText).map(r=>r.insertText.text),['Week 2','Final']);
  for (const r of requests.filter(r=>r.createShape)) assert.equal(r.createShape.elementProperties.pageObjectId,added.slide_id);
  for (const p of posts){
    assert.equal(p.url,'https://slides.googleapis.com/v1/presentations/deck:batchUpdate');
    assert.equal(p.body.writeControl.requiredRevisionId,deck.revisionId);
  }
});
