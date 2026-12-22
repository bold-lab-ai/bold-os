const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createTextLibrary, _internal } = require('../functions/text-library.js');

test('file names are cleaned and must have a known extension', () => {
  assert.deepStrictEqual(_internal.checkedName('Job description.pdf'), { name: 'Job-description.pdf', type: 'application/pdf' });
  assert.deepStrictEqual(_internal.checkedName('notes.TXT'), { name: 'notes.TXT', type: 'text/plain' });
  assert.deepStrictEqual(_internal.checkedName('../../etc/memo.docx'), { name: 'etc-memo.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  assert.throws(() => _internal.checkedName('run.sh'), /Use a .pdf/);
  assert.throws(() => _internal.checkedName(''), /Use a .pdf/);
});

test('files are limited to 5 MB and must decode', () => {
  assert.strictEqual(_internal.checkedBytes(Buffer.from('hello').toString('base64')).toString(), 'hello');
  assert.throws(() => _internal.checkedBytes('not base64!'), /Couldn’t read/);
  assert.throws(() => _internal.checkedBytes(''), /Couldn’t read/);
  assert.throws(() => _internal.checkedBytes(Buffer.alloc(_internal.MAX_BYTES + 1).toString('base64')), /5 MB/);
});

test('a source link is https only', () => {
  assert.strictEqual(_internal.checkedUrl('https://jobs.example.org/postdoc'), 'https://jobs.example.org/postdoc');
  assert.throws(() => _internal.checkedUrl('http://plain.org/x'), /https:\/\//);
  assert.throws(() => _internal.checkedUrl('https://a b'), /https:\/\//);
  assert.throws(() => _internal.checkedUrl(''), /https:\/\//);
});

test('a page’s text is its text: the markup goes, what it says stays', () => {
  assert.strictEqual(_internal.htmlToText('<html><head><title>t</title><style>p{}</style></head><body><h1>Hello</h1><p>World &amp; friends</p></body></html>'), 'Hello\nWorld & friends');
});

test('script, style and comments are not the page’s text', () => {
  assert.strictEqual(_internal.htmlToText('<p>a</p><script>evil()</script><!-- c --><style>b{}</style><p>b</p>'), 'a\nb');
});

test('&amp; is decoded last, so an &amp;lt; the page said stays an &lt;', () => {
  assert.strictEqual(_internal.htmlToText('<p>&amp;lt;</p>'), '&lt;');
});

test('br and li end a line', () => {
  assert.strictEqual(_internal.htmlToText('<p>a<br>b</p><ul><li>one</li><li>two</li></ul>'), 'a\nb\n\n• one\n\n• two');
});

test('numeric entities are what the page said', () => {
  assert.strictEqual(_internal.htmlToText("<p>it&#8217;s &#169;</p>"), 'it’s ©');
});

test('a page that says nothing readable says so, and to paste the text', async () => {
  const fetchHtml = (status, body) => async () => ({ ok: status === 200, status, headers: { get: h => (h.toLowerCase() === 'content-type' ? 'text/html' : null) }, text: async () => body });
  const plain = async () => ({ ok: true, status: 200, headers: { get: h => (h.toLowerCase() === 'content-type' ? 'text/plain' : null) }, text: async () => 'plain text' });
  const octet = async () => ({ ok: true, status: 200, headers: { get: h => (h.toLowerCase() === 'content-type' ? 'application/octet-stream' : null) }, text: async () => 'x' });
  assert.strictEqual(await _internal.fetchPage('https://x.org/job', fetchHtml(200, '<html><body><h1>Job</h1><p>We are hiring.</p></body></html>')), 'Job\nWe are hiring.');
  assert.strictEqual(await _internal.fetchPage('https://x.org/job', plain), 'plain text');
  await assert.rejects(_internal.fetchPage('https://x.org', async () => { throw new Error('net'); }), /Couldn’t reach that page/);
  await assert.rejects(_internal.fetchPage('https://x.org', fetchHtml(404, 'no')), /couldn’t be read \(the site said 404\)/);
  await assert.rejects(_internal.fetchPage('https://x.org', fetchHtml(200, '<html><body><script>draw()</script></body></html>')), /Couldn’t read any text/);
  await assert.rejects(_internal.fetchPage('https://x.org', octet), /isn’t a page of text/);
});

test('a file’s text is as it is: text as it is, a PDF and a Word document read', async () => {
  assert.strictEqual((await _internal.extractText(Buffer.from('hello\n'), 'text/plain')).trim(), 'hello');
  const pdfBytes = fs.readFileSync(path.join(__dirname, '..', 'functions', 'node_modules', 'pdf-parse', 'test', 'data', '02-valid.pdf'));
  assert.match(await _internal.extractText(pdfBytes, 'application/pdf'), /Performance evaluation/);
  const JSZip = require('../functions/node_modules/jszip');
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello text library</w:t></w:r></w:p></w:body></w:document>');
  assert.match(await _internal.extractText(await zip.generateAsync({ type: 'nodebuffer' }), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), /Hello text library/);
});

// A Firestore and a Storage bucket that keep everything in memory.
function fakes(doc) {
  const docs = { t1: doc };
  const files = {};
  const db = { collection: () => ({ doc: id => ({
    get: async () => ({ exists: id in docs, data: () => docs[id] }),
    update: async patch => { docs[id] = Object.assign({}, docs[id], patch); },
  }) }) };
  const bucket = { file: p => ({
    save: async bytes => { files[p] = bytes; },
    delete: async () => { delete files[p]; },
    getSignedUrl: async opts => ['https://signed/' + p + '?d=' + encodeURIComponent(opts.responseDisposition)],
  }) };
  return { docs, files, lib: createTextLibrary({ db, bucket, now: () => 1000 }) };
}

test('uploading puts the file on the entry and replaces the old one', async () => {
  const f = fakes({ title: 'T', file: { path: 'texts/t1/1-old.pdf' } });
  f.files['texts/t1/1-old.pdf'] = Buffer.from('old');
  const by = { email: 'exec@lab.org', name: 'An Exec' };
  const r = await f.lib.upload('t1', 'job.pdf', Buffer.from('new').toString('base64'), by);
  assert.deepStrictEqual(r, { name: 'job.pdf', size: 3 });
  assert.deepStrictEqual(Object.keys(f.files), ['texts/t1/1000-job.pdf']);
  assert.strictEqual(f.docs.t1.file.path, 'texts/t1/1000-job.pdf');
  assert.strictEqual(f.docs.t1.updatedBy, 'exec@lab.org');
});

test('a link names the file, and an entry without one has none', async () => {
  const f = fakes({ title: 'T', file: { path: 'texts/t1/1-a.pdf', name: 'a.pdf' } });
  const r = await f.lib.link('t1');
  assert.match(r.url, /texts\/t1\/1-a\.pdf/);
  assert.match(decodeURIComponent(r.url), /filename="a\.pdf"/);
  const g = fakes({ title: 'T' });
  await assert.rejects(g.lib.link('t1'), /no file/);
  await assert.rejects(g.lib.link('missing'), /No such entry/);
  await assert.rejects(g.lib.link('../x'), /No such entry/);
});

test('removing deletes the file and clears the entry', async () => {
  const f = fakes({ title: 'T', file: { path: 'texts/t1/1-a.pdf' } });
  f.files['texts/t1/1-a.pdf'] = Buffer.from('a');
  await f.lib.remove('t1', { email: 'exec@lab.org', name: 'An Exec' });
  assert.deepStrictEqual(f.files, {});
  assert.strictEqual(f.docs.t1.file, null);
});

test('a file’s text is copied before the entry exists, to be checked', async () => {
  const f = fakes({ title: 'T' });
  assert.deepStrictEqual(await f.lib.extract('notes.txt', Buffer.from('  hello world\n').toString('base64')), { name: 'notes.txt', type: 'text/plain', text: 'hello world' });
  await assert.rejects(f.lib.extract('notes.txt', Buffer.from('   \n').toString('base64')), /no text to copy/);
  await assert.rejects(f.lib.extract('run.sh', Buffer.from('x').toString('base64')), /Use a .pdf/);
});
