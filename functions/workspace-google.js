// Google-native content only. File IDs come from the project library, and
// requests are constructed here rather than accepting arbitrary batch updates.
const {createHash, randomBytes} = require('node:crypto');
const textRuns = text => (text?.textElements || []).map(e => e.textRun?.content || '').join('');
function shapes(elements){
  return (elements || []).map(e => {
    if (e.elementGroup) return shapes(e.elementGroup.children);
    if (e.table) return e.table.tableRows.map(row => row.tableCells.map(c => textRuns(c.text)).join('\t')).join('\n');
    return textRuns(e.shape?.text);
  }).filter(Boolean).join('\n');
}
function slidesText(deck){
  return (deck.slides || []).map((slide,i) => {
    const notes = slide.slideProperties?.notesPage;
    const speaker = notes?.notesProperties?.speakerNotesObjectId;
    const body = speaker && shapes(notes.pageElements?.filter(e => e.objectId === speaker));
    return ['Slide ' + (i+1), shapes(slide.pageElements), body && 'Speaker notes: ' + body].filter(Boolean).join('\n');
  }).join('\n\n');
}
function docText(doc){
  function blocks(content){
    return (content || []).map(({ paragraph:p, table }) => {
      if (table) return table.tableRows.map(r => r.tableCells.map(c => blocks(c.content).trim()).join('\t')).join('\n') + '\n';
      if (!p) return '';
      const h = /^HEADING_([1-6])$/.exec(p.paragraphStyle?.namedStyleType);
      return (h ? '#'.repeat(Number(h[1])) + ' ' : '') + p.elements.map(e => e.textRun?.content || '').join('');
    }).join('');
  }
  function tab(t){ return [t.title, blocks(t.documentTab?.body?.content), ...(t.childTabs || []).map(tab)].join('\n'); }
  return doc.tabs?.length ? doc.tabs.map(tab).join('\n') : blocks(doc.body?.content);
}

function tabs(file){
  const flatten = tab => [tab, ...(tab.childTabs || []).flatMap(flatten)];
  return (file.tabs || []).flatMap(flatten);
}

// Use explicit text boxes so a deck with a custom theme needs no particular
// layout or placeholder names. Position the boxes relative to the page size.
function newSlide(file, title, text){
  const id = () => 'bold_' + randomBytes(12).toString('hex');
  const pageObjectId = id();
  const requests = [{createSlide:{objectId:pageObjectId,slideLayoutReference:{predefinedLayout:'BLANK'}}}];
  const points = d => d.unit === 'EMU' ? d.magnitude/12700 : d.magnitude;
  const w = points(file.pageSize.width), h = points(file.pageSize.height);
  function box(value, y, height, size, bold){
    const objectId = id();
    requests.push({createShape:{objectId,shapeType:'TEXT_BOX',elementProperties:{
      pageObjectId,
      size:{width:{magnitude:w*.88,unit:'PT'},height:{magnitude:h*height,unit:'PT'}},
      transform:{scaleX:1,scaleY:1,translateX:w*.06,translateY:h*y,unit:'PT'}
    }}}, {insertText:{objectId,insertionIndex:0,text:value}},
    {updateTextStyle:{objectId,textRange:{type:'ALL'},style:{fontSize:{magnitude:size,unit:'PT'},bold},fields:'fontSize,bold'}});
  }
  box(title,.06,.2,28,true);
  if (text) box(text,.28,.66,17,false);
  return requests;
}
function googleEditors({googleFetch,HttpsError}){
  const invalid = message => {throw new HttpsError('invalid-argument',message);};
  const conflict = message => {throw new HttpsError('failed-precondition',message);};
  async function snapshot(item){
    const doc = item.kind==='doc';
    const url = (doc ? 'https://docs.googleapis.com/v1/documents/' : 'https://slides.googleapis.com/v1/presentations/') + encodeURIComponent(item.driveId);
    const file = await googleFetch('GET',url+(doc?'?includeTabsContent=true':''));
    // Bind the read token to this file, even if a meeting entry is replaced.
    const revision = file.revisionId && createHash('sha256').update(JSON.stringify([url,file.revisionId])).digest('hex');
    return {doc,url,file,revision};
  }
  async function read(item){
    const {doc,file,revision} = await snapshot(item);
    const content = doc ?
      {text:docText(file),tabs:tabs(file).map(t=>({tab_id:t.tabId,title:t.title}))} :
      {text:slidesText(file),slides:(file.slides || []).map((s,i)=>({slide_id:s.objectId,number:i+1}))};
    return revision ? {...content,google_revision:revision} : content;
  }
  function build(doc,file,a){
    const {operation,text,find,title,tab_id,slide_id}=a;
    const valid = (s,max) => typeof s==='string' && s.length<=max && !/[\x00-\x08\x0b-\x1f]/.test(s);
    if (!valid(text,20000)) invalid('Supply plain text up to 20,000 characters. Use LF for new lines.');
    if (operation!=='replace_text' && find!==undefined || operation!=='add_slide' && title!==undefined)
      invalid('Use find only for replace_text and title only for add_slide.');
    const preview = {operation,text};
    if (!doc && operation==='add_slide'){
      if (tab_id!==undefined || slide_id!==undefined || !valid(title,180) || !title.trim())
        invalid('Supply a slide title up to 180 characters and omit the target ids.');
      return {preview:{...preview,title},requests:newSlide(file,title,text)};
    }
    let slide, scope;
    if (doc){
      const all = tabs(file);
      const tab = tab_id===undefined && all.length===1 ? all[0] : all.find(t=>t.tabId===tab_id);
      if (slide_id!==undefined || !tab?.tabId) invalid('Choose a tab_id from this document.');
      preview.tab_id = tab.tabId;
      preview.tab_title = tab.title;
      if (operation==='append_text'){
        if (!text) invalid('Give text to append.');
        return {preview,requests:[{insertText:{endOfSegmentLocation:{tabId:tab.tabId},text}}]};
      }
      scope = {tabsCriteria:{tabIds:[tab.tabId]}};
    } else {
      slide = (file.slides || []).find(s=>s.objectId===slide_id);
      if (tab_id!==undefined || !slide?.objectId) invalid('Choose a slide_id from this deck.');
      preview.slide_id = slide.objectId;
      preview.slide_number = file.slides.indexOf(slide)+1;
      if (operation==='set_speaker_notes'){
        const page = slide.slideProperties?.notesPage;
        const objectId = page?.notesProperties?.speakerNotesObjectId;
        if (!objectId) invalid('This slide has no editable speaker notes.');
        const previous = textRuns(page.pageElements?.find(e=>e.objectId===objectId)?.shape?.text).replace(/\n$/,'');
        const requests = [];
        if (previous===text) invalid('The notes are already up to date.');
        if (previous) requests.push({deleteText:{objectId,textRange:{type:'ALL'}}});
        if (text) requests.push({insertText:{objectId,insertionIndex:0,text}});
        return {preview,requests};
      }
      scope = {pageObjectIds:[slide.objectId]};
    }
    if (operation!=='replace_text') invalid('That operation is unavailable for this file type.');
    if (!valid(find,2000) || !find.trim() || find===text) invalid('Give distinct search and replacement text. Search up to 2,000 characters.');
    return {preview:{...preview,find},requests:[{replaceAllText:{
      containsText:{text:find,matchCase:true},replaceText:text,...scope
    }}]};
  }
  async function edit(item,a,recheck){
    if (!a.google_revision) invalid('Read this file with project_workspace first and supply google_revision.');
    const {doc,url,file,revision} = await snapshot(item);
    if (!revision || revision!==a.google_revision) conflict('The file changed or is read-only. Read it again before editing.');
    const {preview,requests} = build(doc,file,a);
    await recheck();
    if (a.confirmed!==true) return {applied:false,preview};
    let response;
    try {
      response = await googleFetch('POST',url+':batchUpdate',{requests,writeControl:{requiredRevisionId:file.revisionId}});
    } catch (err){
      if (err.status===400) conflict('Google rejected this edit. Read the latest revision and check the proposed change.');
      conflict('Could not confirm the Google edit. Read the file before trying again.');
    }
    const result = {applied:true,operation:a.operation};
    if (a.operation==='replace_text'){
      result.replacements = response.replies[0].replaceAllText?.occurrencesChanged || 0;
      result.applied = result.replacements>0;
    }
    if (a.operation==='add_slide') result.slide_id = requests[0].createSlide.objectId;
    return result;
  }
  return {read,edit};
}
module.exports = {googleEditors,docText,slidesText};
