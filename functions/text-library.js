// The Text library (text-library.html): BOLD-exec's reusable texts — job descriptions, key
// emails, descriptions of the lab, bios, acknowledgements — kept so they're easy to find and
// never reinvented. The text itself is copied exactly from where it comes from (pasted, a file,
// or a link's page), nothing added, nothing left out; whoever adds it checks it before saving.
// The entry's text is written by whoever has the Text library's Edit, under the rules
// (texts/{id}); an entry added from a file keeps the original under texts/<id>/ in Storage,
// which no client reads or writes (storage.rules) — textFile keeps it there, takes the text
// out of it before the entry exists (so it can be checked), and gives whoever has the Text
// library's View a short-lived link to it. textFetch copies a page's text as-is for an entry
// from a link, and says so when the page can't be read (LinkedIn and X are drawn by the
// browser: those come in pasted).
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_HTML = 5 * 1024 * 1024;
const MAX_TEXT = 200000;
const LINK_MINUTES = 10;
// Files kept with an entry: the ones the library is for.
const TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown',
};

// An error the member can act on: its message is shown (textFile, textFetch in index.js).
function userError(message, code) {
  const err = new Error(message);
  err.libCode = code || 'invalid-argument';
  return err;
}

// The name it's saved and downloaded under: letters, digits, dot, dash and underscore,
// with an extension from TYPES. Returns { name, type } or throws.
function checkedName(name) {
  const clean = String(name || '').trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '').slice(0, 100);
  const ext = (clean.match(/\.([A-Za-z0-9]+)$/) || [])[1];
  const type = ext && TYPES[ext.toLowerCase()];
  if (!clean || !type) throw userError('Use a .pdf, .docx, .txt or .md file.');
  return { name: clean, type };
}

function checkedBytes(base64) {
  if (typeof base64 !== 'string' || base64.length > MAX_BYTES * 1.4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw userError('Couldn’t read the file. Try again.');
  const bytes = Buffer.from(base64, 'base64');
  if (!bytes.length) throw userError('The file is empty.');
  if (bytes.length > MAX_BYTES) throw userError('The file must be 5 MB or smaller.');
  return bytes;
}

// A link a page's text is copied from: https only (the lab's texts aren't asked of an
// unencrypted page), 2000 characters or fewer.
function checkedUrl(url) {
  const u = String(url || '').trim();
  if (!/^https:\/\/[^\s]+$/.test(u)) throw userError('Give a link that starts with https://.');
  if (u.length > 2000) throw userError('That link is too long.');
  return u;
}

// The page's text as-is: what the page says, with its markup gone (script, style and the
// like are not the page's text; a block ends a line), nothing else added or left out.
// &amp; is decoded last, so an &amp;lt; the page said stays an &lt;.
function htmlToText(html) {
  let s = String(html || '');
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<(script|style|noscript|template|svg|iframe|head)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<\/(p|div|section|article|li|ul|ol|table|tr|blockquote|pre|header|footer|main|nav|aside|h[1-6]|figure|figcaption|form|fieldset|details|summary)>/gi, '\n');
  s = s.replace(/<(br|hr)\s*\/?>/gi, '\n');
  s = s.replace(/<li[^>]*>/gi, '\n• ');
  s = s.replace(/<[^>]+>/g, ' ');
  s = s.replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&hellip;/gi, '…')
    .replace(/&rsquo;/gi, '’')
    .replace(/&lsquo;/gi, '‘')
    .replace(/&rdquo;/gi, '”')
    .replace(/&ldquo;/gi, '“')
    .replace(/&#(\d+);/g, (m, n) => { try { return String.fromCodePoint(Number(n)); } catch (e) { return ' '; } })
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch (e) { return ' '; } })
    .replace(/&amp;/gi, '&');
  return s.split('\n').map(l => l.replace(/[ \t\u00a0]+/g, ' ').trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n').trim();
}

// A file's text as-is: text and Markdown as they are, a PDF and a Word document by their
// own readers (required here, as only this uses them).
async function extractText(bytes, type) {
  if (type === 'application/pdf') {
    const pdf = require('pdf-parse');
    const r = await pdf(bytes);
    return String(r.text || '');
  }
  if (type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    const mammoth = require('mammoth');
    const r = await mammoth.extractRawText({ buffer: bytes });
    return String(r.value || '');
  }
  return bytes.toString('utf8');
}

// A page's text, fetched where a client shouldn't (index.js textFetch). `fetchImpl` is for
// the tests. Throws a userError when the page can't be read, saying to paste the text.
async function fetchPage(url, fetchImpl) {
  const fn = fetchImpl || fetch;
  let res;
  try {
    res = await fn(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; BOLD.OS text library)', 'accept': 'text/html,text/plain;q=0.9,*/*;q=0.5' },
    });
  } catch (err) {
    throw userError('Couldn’t reach that page. Check the link, or paste the text instead.', 'not-found');
  }
  if (!res.ok) throw userError('That page couldn’t be read (the site said ' + res.status + '). Paste the text instead.', 'not-found');
  let body;
  try { body = await res.text(); } catch (err) { throw userError('Couldn’t read that page. Paste the text instead.', 'not-found'); }
  if (body.length > MAX_HTML) throw userError('That page is too long to copy. Paste the text instead.', 'invalid-argument');
  const ctype = String(res.headers.get('content-type') || '').toLowerCase();
  let text;
  if (ctype.indexOf('text/html') >= 0 || ctype.indexOf('application/xhtml') >= 0) text = htmlToText(body);
  else if (ctype.indexOf('text/plain') >= 0) text = body.trim();
  else if (!ctype) text = /<\s*(!doctype|html)/i.test(body) ? htmlToText(body) : body.trim();
  else throw userError('That link isn’t a page of text (it’s ' + ctype + '). Paste the text instead.', 'not-found');
  if (!text) throw userError('Couldn’t read any text from that page — it may be drawn by the browser, as LinkedIn and X are. Paste the text instead.', 'not-found');
  if (text.length > MAX_TEXT) throw userError('That page’s text is too long to keep (' + text.length + ' characters; the library keeps ' + MAX_TEXT + ' or fewer). Paste the part you need.', 'invalid-argument');
  return text;
}

function validId(id) { return typeof id === 'string' && /^[a-z0-9-]{1,64}$/.test(id); }

function createTextLibrary({ db, bucket, now = () => Date.now() }) {
  const texts = db.collection('texts');
  async function entry(id) {
    if (!validId(id)) throw userError('No such entry.', 'not-found');
    const snap = await texts.doc(id).get();
    if (!snap.exists) throw userError('No such entry.', 'not-found');
    return snap;
  }
  // A new file replaces the entry's old one (deleted once the entry points at the new one).
  async function upload(id, fileName, base64, by) {
    const snap = await entry(id);
    const { name, type } = checkedName(fileName);
    const bytes = checkedBytes(base64);
    const at = now();
    const path = 'texts/' + id + '/' + at + '-' + name;
    await bucket.file(path).save(bytes, { resumable: false, metadata: { contentType: type } });
    const old = (snap.data().file || {}).path;
    try {
      await texts.doc(id).update({ file: { path, name, type, size: bytes.length, at, by }, updatedAt: at, updatedBy: by.email, updatedName: by.name });
    } catch (err) { await bucket.file(path).delete({ ignoreNotFound: true }).catch(() => {}); throw err; }
    if (old && old !== path) await bucket.file(old).delete({ ignoreNotFound: true }).catch(() => {});
    return { name, size: bytes.length };
  }
  async function remove(id, by) {
    const snap = await entry(id);
    const old = (snap.data().file || {}).path;
    await texts.doc(id).update({ file: null, updatedAt: now(), updatedBy: by.email, updatedName: by.name });
    if (old) await bucket.file(old).delete({ ignoreNotFound: true }).catch(() => {});
    return { removed: true };
  }
  // A signed link that works for LINK_MINUTES, saving the file under its own name.
  async function link(id) {
    const f = (await entry(id)).data().file;
    if (!f || !f.path) throw userError('This entry has no file.', 'not-found');
    const [url] = await bucket.file(f.path).getSignedUrl({
      version: 'v4', action: 'read', expires: now() + LINK_MINUTES * 60 * 1000,
      responseDisposition: 'attachment; filename="' + f.name + '"',
    });
    return { url, name: f.name };
  }
  // A file's text as-is, before the entry exists: whoever adds it checks it before saving.
  async function extract(fileName, base64) {
    const { name, type } = checkedName(fileName);
    const bytes = checkedBytes(base64);
    const text = (await extractText(bytes, type)).trim();
    if (!text) throw userError('That file has no text to copy (it may be a scan). Paste the text instead.', 'not-found');
    if (text.length > MAX_TEXT) throw userError('That file’s text is too long to keep (' + text.length + ' characters; the library keeps ' + MAX_TEXT + ' or fewer). Paste the part you need.', 'invalid-argument');
    return { name, type, text };
  }
  async function fetch(url) {
    const u = checkedUrl(url);
    return { url: u, text: await fetchPage(u) };
  }
  return { upload, remove, link, extract, fetch };
}

module.exports = { createTextLibrary, _internal: { checkedName, checkedBytes, checkedUrl, htmlToText, extractText, fetchPage, validId, MAX_BYTES, MAX_HTML, MAX_TEXT, LINK_MINUTES } };
