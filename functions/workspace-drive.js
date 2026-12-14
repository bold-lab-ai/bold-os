// Lab-owned files only. Never dereference a pasted URL or a caller-supplied Drive id.
const { randomBytes } = require('node:crypto');
const types = { doc:'application/vnd.google-apps.document', slides:'application/vnd.google-apps.presentation', sheet:'application/vnd.google-apps.spreadsheet' };
const MAX = 5 * 1024 * 1024;
const {googleEditors, docText, slidesText} = require('./workspace-google');
async function pdfText(bytes){
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdf.getDocument({data:new Uint8Array(bytes), isEvalSupported:false, useSystemFonts:false, verbosity:0});
  try {
    const file = await task.promise;
    if (file.numPages > 150) throw Error('Too many pages');
    const pages = [];
    for (let i=1; i<=file.numPages; i++) {
      const page = await file.getPage(i);
      pages.push((await page.getTextContent()).items.map(t => (t.str || '') + (t.hasEOL ? '\n' : '')).join(' '));
      page.cleanup();
    }
    return pages.join('\n\n');
  } finally { await task.destroy(); }
}
function drive({ googleFetch, googleToken, DRIVE, googleAddressesFor, HttpsError }){
  const fail = message => { throw new HttpsError('invalid-argument',message); };
  const folderRef = ws => ws.collection('private').doc('drive');
  // Always reconcile against current membership, even for delayed/retried events.
  async function sync(ws, removed, attempt=0){
    const folder = removed || (await folderRef(ws).get()).data()?.id;
    if (!folder) return;
    const members = removed ? [] : (await ws.get()).data()?.members || [];
    const addresses = async list => [...new Set(await googleAddressesFor(list))].sort();
    const original = await addresses(members);
    const wanted = new Set(original);
    const url = DRIVE + '/' + folder + '/permissions';
    let token, current = [];
    do {
      const page = await googleFetch('GET',url+'?fields=nextPageToken,permissions(id,emailAddress,role)&pageSize=100'+(token?'&pageToken='+encodeURIComponent(token):''));
      current.push(...(page.permissions || []));
      token = page.nextPageToken;
    } while (token);
    for (const p of current){
      const keep = wanted.delete((p.emailAddress || '').toLowerCase());
      if (!keep && p.role !== 'owner') await googleFetch('DELETE',url+'/'+p.id);
    }
    for (const emailAddress of wanted) {
      await googleFetch('POST',url+'?sendNotificationEmail=false',{type:'user',role:'writer',emailAddress});
    }
    // A concurrent removal must win over an older permission grant.
    if (removed) return;
    const latest = (await ws.get()).data()?.members || [];
    if (JSON.stringify(await addresses(latest)) === JSON.stringify(original)) return;
    // File creation can also run this outside a retryable Firestore trigger.
    // Correct stale grants before making any new files in the folder.
    if (attempt < 2) return sync(ws, null, attempt+1);
    throw new Error('Membership changed during Drive sync. Retry.');
  }
  const discard = id => googleFetch('PATCH', DRIVE+'/'+id, {trashed:true});
  async function folderFor(ws, title){
    const ref = folderRef(ws);
    let folder = (await ref.get()).data();
    if (!folder){
      // Create at the lab account's root to avoid inherited access from a shared parent.
      const candidate = await googleFetch('POST',DRIVE+'?ignoreDefaultVisibility=true&fields=id',{
        name:title+' — Workspace', mimeType:'application/vnd.google-apps.folder',writersCanShare:false
      });
      try { await ref.create({id:candidate.id}); folder = candidate; }
      catch (err){
        await discard(candidate.id);
        if (err.code !== 6) throw err;
        folder = (await ref.get()).data();
      }
    }
    await sync(ws);
    return folder.id;
  }
  async function create(ws, projectTitle, item, base64){
    const upload = item.kind === 'file';
    if (upload && (typeof base64 !== 'string' || !base64 || Buffer.byteLength(base64,'base64') > MAX || /[^a-zA-Z0-9+/=]/.test(base64))) fail('Choose a file up to 5 MB.');
    const meta = {name:item.title, parents:[await folderFor(ws, projectTitle)], writersCanShare:false};
    if (!upload) return googleFetch('POST',DRIVE+'?ignoreDefaultVisibility=true&fields=id,webViewLink',{...meta, mimeType:types[item.kind]});
    const boundary = randomBytes(24).toString('hex');
    const body = Buffer.concat([Buffer.from('--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(meta)+
      '\r\n--'+boundary+'\r\nContent-Type: application/octet-stream\r\n\r\n'),Buffer.from(base64,'base64'),Buffer.from('\r\n--'+boundary+'--')]);
    return googleFetch('POST','https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&ignoreDefaultVisibility=true&fields=id,webViewLink',body,'multipart/related; boundary='+boundary);
  }
  const editors = googleEditors({googleFetch, HttpsError});
  async function read(item, range){
    const id = encodeURIComponent(item.driveId);
    if (item.kind === 'doc' || item.kind === 'slides') return editors.read(item);
    if (item.kind === 'sheet'){
      range = range || 'A1:Z100';
      const m = /^(?:[^!\r\n]{1,100}!)?([A-Z]{1,3})([1-9]\d{0,6})(?::([A-Z]{1,3})([1-9]\d{0,6}))?$/.exec(range);
      const col = s => [...s].reduce((v,c) => v*26+c.charCodeAt(0)-64,0);
      if (!m || m[3] && (col(m[3])<col(m[1]) || +m[4]<+m[2] || (col(m[3])-col(m[1])+1)*(m[4]-m[2]+1)>5000)) fail('Use an A1 range of up to 5,000 cells.');
      const sheet = await googleFetch('GET','https://sheets.googleapis.com/v4/spreadsheets/'+id+'/values/'+encodeURIComponent(range));
      return [sheet.range,...(sheet.values || []).map(row => row.join('\t'))].join('\n');
    }
    if (!/\.(pdf|csv|tsv|md|txt|json)$/i.test(item.title)) fail('Text preview is unavailable for this file format.');
    const response = await fetch(DRIVE+'/'+id+'?alt=media',{headers:{Authorization:'Bearer '+await googleToken()},signal:AbortSignal.timeout(20000)});
    if (!response.ok) throw Error('Drive download failed');
    let size=0;
    const chunks=[];
    for await (const chunk of response.body){
      if ((size+=chunk.length)>MAX) fail('This file exceeds 5 MB.');
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    return /\.pdf$/i.test(item.title) ? pdfText(bytes) : bytes.toString('utf8');
  }
  return {create, discard, read, sync, edit:editors.edit};
}
module.exports = {drive, docText, slidesText, pdfText};
