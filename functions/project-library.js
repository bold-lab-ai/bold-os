// All child documents are server-only under the default deny rule. The parent
// itself is visible more widely, so no library metadata belongs on that record.
// The folder and missing document entries are virtual, including on old projects.
// Listing a workspace (also through the MCP) never provisions Drive files.
const pitch = require('./project-pitch');
const sections = ['Project','Meetings','Experiments'].map(title => ({
  id:title.toLowerCase(), title, kind:'section', parent:'', fixed:true
}));
const [project,meetingSection,experiments] = sections;
const abstract = {id:'abstract',title:'Project abstract',kind:'page',parent:project.id,fixed:true};
const reading = {id:'reading-list',title:'Reading list',kind:'page',parent:project.id,fixed:true,version:0};
const builtInParents = new Map([...sections,abstract,reading].map(entry => [entry.id,entry]));
const log = {id:'experiments-doc', title:'Experiments', kind:'doc', parent:experiments.id, fixed:true};
function meetings(ws){
  return [['notes','Meeting notes','doc'],['deck','Meeting slides','slides']].flatMap(([key,title,kind]) => {
    const own = ws[key === 'notes' ? 'ownNotesUrl' : 'ownDeckUrl'];
    const url = own || ws[key+'Url'];
    if (!/^https?:\/\//i.test(url || '')) return [{id:key,title,kind,meeting:true,parent:meetingSection.id,missing:true}];
    const driveId = !own && ws[key+'Id'];
    return [{id:key,title,kind:driveId ? kind : 'link',url,meeting:true,parent:meetingSection.id,...(driveId ? {driveId} : {})}];
  });
}
function summary({driveId, body, ...item}){ return item; }
function library({db, drive, HttpsError, readProjectCard}){
  function fail(code, message){ throw new HttpsError(code,message); }
  const invalid = message => fail('invalid-argument',message);
  function key(id){
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) invalid('Invalid project or item.');
    return id;
  }
  function member(snap,email){
    const ws = snap.data();
    if (!Array.isArray(ws?.members) || !ws.members.includes(email)) fail('permission-denied','Only project members can open this workspace.');
    return ws;
  }
  async function google(run){
    try { return await run(); }
    catch (err){
      if (err instanceof HttpsError) throw err;
      fail('failed-precondition','Could not access this file. Check the Google connection and file permissions, then try again.');
    }
  }
  return async function run(email, data, workspaceWrite=false){
    const wsRef = db.collection('projectWorkspaces').doc(key(data.project));
    const ws = member(await wsRef.get(),email);
    async function checked(result){
      member(await wsRef.get(),email);
      return result;
    }
    const items = wsRef.collection('library');
    const {action,id} = data;
    if (action === 'createExperiments'){
      // Claim setup before contacting Drive. A retried approval, or two members
      // setting up the same older project, must not create two shared Docs.
      const ref = items.doc(log.id);
      const lock = wsRef.collection('private').doc('experiments');
      const token = require('node:crypto').randomUUID();
      const existing = await db.runTransaction(async tx => {
        member(await tx.get(wsRef),email);
        const saved = (await tx.get(ref)).data();
        if (saved) return saved;
        if ((await tx.get(lock)).data()?.until > Date.now())
          fail('failed-precondition','The Experiments document is being created. Refresh in a moment.');
        tx.set(lock,{token,until:Date.now()+180000});
        return null;
      });
      if (existing) return summary(existing);
      let file;
      try {
        file = await google(() => drive.create(wsRef,ws.title,{...log,title:ws.title+' — Experiments'}));
        const record = {...log,version:1,updated:Date.now(),driveId:file.id,url:file.webViewLink};
        await db.runTransaction(async tx => {
          member(await tx.get(wsRef),email);
          if ((await tx.get(lock)).data()?.token !== token) fail('failed-precondition','Refresh the workspace and try again.');
          tx.set(ref,record);
          tx.delete(lock);
        });
        return summary(record);
      } catch (err){
        // An ambiguous commit may have succeeded. Never trash the saved file.
        const saved = await db.runTransaction(async tx => {
          const record = (await tx.get(ref)).data();
          if ((await tx.get(lock)).data()?.token === token) tx.delete(lock);
          return record;
        });
        if (file && saved?.driveId !== file.id) await drive.discard(file.id);
        if (saved) return checked(summary(saved));
        throw err;
      }
    }
    if (action === 'list'){
      const fields = ['id','title','kind','parent','updated','created','url','version'];
      // Inline text belongs to the canvas. Page bodies and file contents are still read on demand.
      if (data.inlineText === true) fields.push('text');
      const rows = await items.select(...fields).get();
      const entries = rows.docs.map(d => d.data());
      const byId = new Map(entries.map(i => [i.id,i]));
      return checked({items:[
        project, abstract, {...reading,...byId.get(reading.id),parent:project.id},
        meetingSection, ...meetings(ws).map(summary), experiments,
        {...log,...(byId.get(log.id) || {missing:true})},
        ...entries.filter(i => i.id !== log.id && i.id !== reading.id)
      ]});
    }
    if (action === 'editGoogle'){
      if (!workspaceWrite) fail('permission-denied','Use an approved personal write token.');
      const ref = items.doc(key(id));
      const resolve = async current => meetings(current).find(i=>i.id===id) || (await ref.get()).data();
      const item = await resolve(ws);
      if (!item?.driveId || !['doc','slides'].includes(item.kind)) invalid('Choose a Google Doc or Slides file managed by this project.');
      const result = await google(() => drive.edit(item,data,async ()=>{
        const latest = await resolve(member(await wsRef.get(),email));
        if (latest?.driveId!==item.driveId || latest.kind!==item.kind)
          fail('failed-precondition','The workspace file changed. Read it again before editing.');
      }));
      return {id,title:item.title,kind:item.kind,...result};
    }
    if (action === 'read' || action === 'history'){
      if (id === abstract.id){
        if (action !== 'read' || data.version != null) invalid('The abstract comes from the project card.');
        const cardId = ws.cardId || wsRef.id;
        const card = (await readProjectCard(cardId,ws.boardId)).data();
        if (!card || (card.projectId || cardId) !== wsRef.id) fail('not-found','This project card is unavailable.');
        const text = String(card.abstractText || '').trim();
        const body = pitch.has(card.pitch) && (!text || text === pitch.text(card.pitch)) ? pitch.markdown(card.pitch) : text;
        return checked({...abstract,body});
      }
      const ref = items.doc(key(id));
      const item = [...meetings(ws),...sections].find(i => i.id === id) || (await ref.get()).data() ||
        (id === log.id && {...log,missing:true}) || (id === reading.id && {...reading,body:''});
      // Older reading lists were stored at the root.
      if (id === reading.id) item.parent = project.id;
      if (!item) fail('not-found','This item is no longer available.');
      if (action === 'history'){
        if (item.kind !== 'page') invalid('Choose a workspace page.');
        const versions = await ref.collection('versions').orderBy('version','desc').limit(50).select('version','updated','title').get();
        return checked({versions: versions.docs.map(d => d.data())});
      }
      if (data.version != null){
        if (item.kind !== 'page' || !Number.isSafeInteger(data.version)) invalid('Invalid page version.');
        const old = (await ref.collection('versions').doc(String(data.version)).get()).data();
        if (!old) fail('not-found','This version is unavailable.');
        return checked(old);
      }
      if (!item.driveId) return checked(item);
      const content = await google(() => drive.read(item,data.range));
      const {text,...details} = typeof content==='string' ? {text:content} : content;
      const offset = data.offset || 0;
      if (!Number.isSafeInteger(offset) || offset<0) invalid('Invalid offset.');
      const body = text.slice(offset,offset+40000);
      return checked({...summary(item),...details,body,nextOffset:offset+body.length<text.length ? offset+body.length : null});
    }
    if (!['save','remove'].includes(action)) invalid('Unknown workspace action.');
    const isReading = id === reading.id;
    if (isReading && (action !== 'save' || data.kind !== 'page' || (data.parent && data.parent !== project.id) || data.title !== reading.title))
      invalid('Only the contents of the reading list can be changed.');
    if ((!isReading && builtInParents.has(id)) || [log.id,'notes','deck'].includes(id)) invalid('Default workspace entries cannot be moved or removed.');
    const ref = id ? items.doc(key(id)) : items.doc();
    const {kind} = data;
    const text = kind === 'text' && typeof data.text === 'string' ? data.text.trim() : '';
    const title = kind === 'text' ? text.split('\n')[0].slice(0,80) : String(data.title || '').trim();
    const parent = isReading ? project.id : data.parent ? key(data.parent) : '';
    const item = {id:ref.id,kind,title,parent,updated:Date.now()};
    if (isReading) item.fixed = true;
    if (action === 'save'){
      if (kind === 'text'){
        if (!text || text.length>10000) invalid('Write up to 10,000 characters in a text block.');
        item.text = text;
      }
      if (!parent && kind === 'section' && sections.some(s => s.title.toLowerCase() === title.toLowerCase()))
        invalid('Use the existing section on the workspace home.');
      if ((!parent || parent === project.id) && kind === 'page' && !isReading && [reading,abstract].some(i => i.title.toLowerCase() === title.toLowerCase()))
        invalid('Use the existing project page in the workspace.');
      if (!['section','text','page','folder','link','doc','sheet','slides','file'].includes(kind)) invalid('Choose an item type.');
      if (!title || title.length>180) invalid('Give this item a title of up to 180 characters.');
      if (title.toLowerCase() === 'experiments' && ((!parent && kind === 'folder') || (parent === experiments.id && kind === 'doc')))
        invalid('Use the existing Experiments entry in the workspace.');
      if (kind === 'page'){
        if (typeof data.body !== 'string' || data.body.length>100000) invalid('Use up to 100,000 characters per page.');
        item.body = data.body;
      }
      if (kind === 'link'){
        let url;
        try { url = new URL(data.url); } catch { invalid('Enter a full web address.'); }
        if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.href.length>2048) invalid('Enter a web address without credentials.');
        item.url = url.href;
      }
      if (!id && ['doc','sheet','slides','file'].includes(kind)){
        const f = await google(() => drive.create(wsRef,ws.title,item,data.base64));
        item.driveId = f.id;
        item.url = f.webViewLink;
      }
    }
    let deleted;
    try {
      await db.runTransaction(async tx => {
        member(await tx.get(wsRef),email);
        const prev = (await tx.get(ref)).data() || (isReading ? reading : null);
        if (id && (!prev || prev.version !== data.version) || !id && prev) {
          fail('failed-precondition','This item changed. Copy your edits, then refresh the workspace to see the latest version.');
        }
        if (action === 'remove'){
          if (!prev) invalid('Choose an item to remove.');
          if (!(await tx.get(items.where('parent','==',id).limit(1))).empty) fail('failed-precondition','Move the items inside it somewhere else first.');
          deleted = prev;
          tx.delete(ref);
          return;
        }
        if (prev && prev.kind !== kind) invalid('Cannot change the item type.');
        if (prev?.driveId) Object.assign(item,{driveId:prev.driveId,url:prev.url});
        // The hierarchy uses parent ids in one collection, independent of Firestore
        // path depth. Only moves need an ancestor walk. Read those ancestors inside
        // the transaction so simultaneous moves cannot introduce a cycle.
        const seen = new Set([ref.id]);
        for (let next=parent; next; ){
          if (seen.has(next)) invalid('An item cannot contain itself. Choose another location.');
          seen.add(next);
          const dest = builtInParents.get(next) || (await tx.get(items.doc(next))).data();
          if (!['section','folder','page'].includes(dest?.kind)) invalid('Choose a page, folder or section in this workspace.');
          if (!prev || prev.parent === parent || builtInParents.has(next)) break;
          next = dest.parent;
        }
        item.created = prev?.created || prev?.updated || item.updated;
        item.version = (prev?.version || 0)+1;
        if (kind === 'page') tx.set(ref.collection('versions').doc(String(item.version)),item);
        tx.set(ref,item);
      });
    } catch (err){
      if (item.driveId && !id) await drive.discard(item.driveId);
      throw err;
    }
    if (deleted){
      if (deleted.kind === 'page') await db.recursiveDelete(ref.collection('versions'));
      return {removed:true};
    }
    return summary(item);
  };
}
module.exports = {library,meetings};
