// The files of items (a `file` field: functions/collections.js), such as a Service desk card's: only people signed in to
// BOLD.OS download them. A file lives in Storage, which no client reads or writes (storage.rules); whoever may change the
// item uploads it, and whoever sees the item gets a short-lived signed link to it, both through listItems
// (functions/list-items.js). The field is written here only.

const MAX_BYTES = 5 * 1024 * 1024;
const LINK_MINUTES = 10;
// Files people download from a lab page: archives, documents and plain text.
const TYPES = {
  zip: 'application/zip', pdf: 'application/pdf', tex: 'text/plain', sty: 'text/plain', bib: 'text/plain',
  txt: 'text/plain', md: 'text/markdown', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

// An error the member can act on: its message is shown (list-items.js).
function userError(message, code) {
  const err = new Error(message);
  err.deskCode = code || 'invalid-argument';
  return err;
}

// The name it's saved and downloaded under: letters, digits, dot, dash and underscore,
// with an extension from TYPES. Returns { name, type } or throws.
function checkedName(name) {
  const clean = String(name || '').trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '').slice(0, 100);
  const ext = (clean.match(/\.([A-Za-z0-9]+)$/) || [])[1];
  const type = ext && TYPES[ext.toLowerCase()];
  if (!clean || !type) throw userError('Use a .zip, .pdf, .tex, .sty, .bib, .txt, .md, .docx or .pptx file.');
  return { name: clean, type };
}

function checkedBytes(base64) {
  if (typeof base64 !== 'string' || base64.length > MAX_BYTES * 1.4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw userError('Couldn’t read the file. Try again.');
  const bytes = Buffer.from(base64, 'base64');
  if (!bytes.length) throw userError('The file is empty.');
  if (bytes.length > MAX_BYTES) throw userError('The file must be 5 MB or smaller.');
  return bytes;
}

function validId(id) { return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id); }

// store: the item's collection; field: which of its fields the file is. The Service desk's stay where they were.
function createItemFiles({ db, bucket, now = () => Date.now() }) {
  const folder = (store, id) => (store === 'serviceDesk' ? 'service-desk' : 'items/' + store) + '/' + id + '/';
  async function item(store, id) {
    if (!validId(id)) throw userError('It isn’t there any more.', 'not-found');
    const snap = await db.collection(store).doc(id).get();
    if (!snap.exists) throw userError('It isn’t there any more.', 'not-found');
    return snap;
  }
  // A new file replaces the old one (deleted once the item points at the new one).
  async function upload(store, id, field, fileName, base64, by) {
    const snap = await item(store, id);
    const { name, type } = checkedName(fileName);
    const bytes = checkedBytes(base64);
    const at = now();
    const path = folder(store, id) + at + '-' + name;
    await bucket.file(path).save(bytes, { resumable: false, metadata: { contentType: type } });
    const old = (snap.data()[field] || {}).path;
    try {
      await snap.ref.update({ [field]: { path, name, type, size: bytes.length, at, by }, updatedAt: at, updatedBy: by.email });
    } catch (err) { await bucket.file(path).delete({ ignoreNotFound: true }).catch(() => {}); throw err; }
    if (old && old !== path) await bucket.file(old).delete({ ignoreNotFound: true }).catch(() => {});
    return { name, size: bytes.length };
  }
  async function remove(store, id, field, by) {
    const snap = await item(store, id);
    const old = (snap.data()[field] || {}).path;
    await snap.ref.update({ [field]: null, updatedAt: now(), updatedBy: by.email });
    if (old) await bucket.file(old).delete({ ignoreNotFound: true }).catch(() => {});
    return { removed: true };
  }
  // What an item that's gone had.
  async function forget(x, fields) {
    for (const f of fields) if (x && x[f] && x[f].path) await bucket.file(x[f].path).delete({ ignoreNotFound: true }).catch(() => {});
  }
  // A signed link that works for LINK_MINUTES, saving the file under its own name.
  async function link(store, id, field) {
    const f = (await item(store, id)).data()[field];
    if (!f || !f.path) throw userError('There’s no file here.', 'not-found');
    const [url] = await bucket.file(f.path).getSignedUrl({
      version: 'v4', action: 'read', expires: now() + LINK_MINUTES * 60 * 1000,
      responseDisposition: 'attachment; filename="' + f.name + '"',
    });
    return { url, name: f.name };
  }
  return { upload, remove, link, forget };
}

module.exports = { createItemFiles, _internal: { checkedName, checkedBytes, validId, MAX_BYTES } };
