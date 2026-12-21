// projectWorkspaces/{pid}/related|baselines: a reference's `purpose`, and the `extracts` saved under a reference or a baseline
// (firebase/firestore.rules, the Research tab, pages/project-research.js). Its people, PIs and admins set a purpose and add
// extracts; whoever added the reference does too when it comes to changing or removing; extracts are only text; the Who can do
// what table still gates everything; whoever sees the project reads them.
//   firebase emulators:exec --only firestore --project demo-test 'node tests/extracts-rules.cjs'
const assert = require('node:assert/strict');
const admin = require('../functions/node_modules/firebase-admin');
const projectId = 'demo-test';
const host = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.FIRESTORE_EMULATOR_HOST = host;
admin.initializeApp({ projectId });
const db = admin.firestore();

const b64 = x => Buffer.from(JSON.stringify(x)).toString('base64url');
const jwt = (email, slackId) => {
  const now = Math.floor(Date.now() / 1000);
  return b64({ alg: 'none', typ: 'JWT' }) + '.' + b64({ iss: `https://securetoken.google.com/${projectId}`, aud: projectId, auth_time: now, iat: now, exp: now + 3600, sub: slackId, user_id: slackId, email, firebase: { identities: { 'oidc.slack': [slackId] }, sign_in_provider: 'oidc.slack' } }) + '.';
};
const val = v => typeof v === 'string' ? { stringValue: v } : typeof v === 'number' ? { integerValue: String(v) } : typeof v === 'boolean' ? { booleanValue: v }
  : Array.isArray(v) ? { arrayValue: { values: v.map(val) } } : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } };
const fieldsOf = data => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, val(v)]));
const DOCS = `projects/${projectId}/databases/(default)/documents`;
const root = `http://${host}/v1/${DOCS}`;
const base = root + '/projectWorkspaces/P1/';
const create = (token, coll, id, data) => fetch(base + coll + '?documentId=' + id, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: fieldsOf(data) }) }).then(r => r.status);
const remove = (token, p) => fetch(base + p, { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } }).then(r => r.status);
const read = (token, p) => fetch(base + p, { headers: { Authorization: 'Bearer ' + token } }).then(r => r.status);
// A PATCH with a field mask, and a batched commit.
// `fields` are the new values; `mask` lists the field paths the write touches (one in the mask and not in `fields` is deleted).
const patch = (token, p, fields, mask) => fetch(base + p + '?' + mask.map(m => 'updateMask.fieldPaths=' + encodeURIComponent(m)).join('&'),
  { method: 'PATCH', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: fieldsOf(fields) }) }).then(r => r.status);
const commit = (token, writes) => fetch(`${root}:commit`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ writes }) }).then(r => r.status);
const name = p => `${DOCS}/projectWorkspaces/P1/${p}`;

async function run() {
  const PI = 'pi@example.org', MIA = 'mia@example.org', MAX = 'max@example.org', OTHER = 'other@example.org', ADDER = 'adder@example.org';
  await db.doc('roles/pis').set({ emails: [PI] });
  await db.doc('roles/admins').set({ emails: [] });
  await db.doc('settings/access').set({ pages: { projects: { view: 'everyone', edit: 'everyone' } } });
  await db.doc('projectWorkspaces/P1').set({ members: [MIA, MAX], title: 'P1' });
  const pi = jwt(PI, 'UPI'), mia = jwt(MIA, 'UMIA'), max = jwt(MAX, 'UMAX'), other = jwt(OTHER, 'UO'), adder = jwt(ADDER, 'UAD');
  const by = e => ({ email: e, name: 'N' });
  const ref = (e, extra) => Object.assign({ url: 'https://arxiv.org/abs/1', by: by(e), at: 1 }, extra || {});
  const S = p => db.doc('projectWorkspaces/P1/' + p);
  // fixtures, made with the admin SDK (no rules)
  await S('related/rPI').set(ref(PI));
  await S('related/rMia').set(ref(MIA, { url: 'https://arxiv.org/abs/2' }));
  await S('related/rAdd').set(ref(ADDER, { url: 'https://arxiv.org/abs/3' }));
  await S('baselines/bMia').set(ref(MIA, { url: 'https://arxiv.org/abs/4' }));
  let n = 0;
  const q = async (parent, writer, extra) => { const id = 'q' + (++n); await S(parent + '/extracts/' + id).set(Object.assign({ text: 'a word-for-word extract', by: by(writer), at: 1 }, extra || {})); return parent + '/extracts/' + id; };
  const extract = (e, extra) => Object.assign({ text: 'a word-for-word extract', by: by(e), at: 1 }, extra || {});

  const cases = [
    // ---------- purpose: allowed ----------
    ['ALLOW a member sets a purpose on a reference someone else added', () => patch(mia, 'related/rPI', { purpose: 'uses' }, ['purpose']), 200],
    ['ALLOW a member clears it', () => patch(mia, 'related/rPI', { purpose: '' }, ['purpose']), 200],
    ['ALLOW each of the six values', async () => { for (const p of ['uses', 'builds-on', 'compares', 'contrasts', 'motivates', 'background']) { const s = await patch(max, 'related/rPI', { purpose: p }, ['purpose']); if (s !== 200) return p + ':' + s; } return 200; }, 200],
    ['ALLOW a PI who is not a member sets one', () => patch(pi, 'related/rMia', { purpose: 'compares' }, ['purpose']), 200],
    ['ALLOW whoever added the reference, though not on the project, sets one', () => patch(adder, 'related/rAdd', { purpose: 'motivates' }, ['purpose']), 200],
    ['ALLOW a reference created with a purpose', () => create(mia, 'related', 'rNew1', ref(MIA, { url: 'https://arxiv.org/abs/10', purpose: 'builds-on' })), 200],
    ['ALLOW a reference created with no purpose, as now', () => create(mia, 'related', 'rNew2', ref(MIA, { url: 'https://arxiv.org/abs/11' })), 200],
    ['ALLOW a baseline created with no purpose, as now', () => create(mia, 'baselines', 'bNew1', ref(MIA, { url: 'https://arxiv.org/abs/12' })), 200],
    // ---------- purpose: refused, each beside its allowed twin above ----------
    ['REFUSE a purpose outside the six', () => patch(mia, 'related/rPI', { purpose: 'vibes' }, ['purpose']), 403],
    ['REFUSE a purpose that is not text', () => patch(mia, 'related/rPI', { purpose: 3 }, ['purpose']), 403],
    ['REFUSE a reference created with a purpose outside the six', () => create(mia, 'related', 'rBad1', ref(MIA, { url: 'https://arxiv.org/abs/13', purpose: 'vibes' })), 403],
    ['REFUSE a purpose on a baseline at create', () => create(mia, 'baselines', 'bBad1', ref(MIA, { url: 'https://arxiv.org/abs/14', purpose: 'uses' })), 403],
    ['REFUSE a purpose, even empty, on a baseline at create', () => create(mia, 'baselines', 'bBad2', ref(MIA, { url: 'https://arxiv.org/abs/15', purpose: '' })), 403],
    ['REFUSE a purpose set on a baseline afterwards', () => patch(mia, 'baselines/bMia', { purpose: 'uses' }, ['purpose']), 403],
    ['REFUSE an update that changes the url', () => patch(mia, 'related/rPI', { url: 'https://arxiv.org/abs/99' }, ['url']), 403],
    ['REFUSE an update that changes who added it', () => patch(mia, 'related/rPI', { by: by(MIA) }, ['by']), 403],
    ['REFUSE an update that changes the note', () => patch(mia, 'related/rPI', { note: 'new' }, ['note']), 403],
    ['REFUSE an update that sets the purpose and the url together', () => patch(mia, 'related/rPI', { purpose: 'uses', url: 'https://arxiv.org/abs/98' }, ['purpose', 'url']), 403],
    ['REFUSE someone not on the project, who did not add it, sets a purpose', () => patch(other, 'related/rPI', { purpose: 'uses' }, ['purpose']), 403],

    // ---------- extracts: create, allowed ----------
    ['ALLOW a member adds an extract under a reference', () => create(mia, 'related/rPI/extracts', 'c1', extract(MIA)), 200],
    ['ALLOW a member adds an extract under a baseline', () => create(mia, 'baselines/bMia/extracts', 'c2', extract(MIA)), 200],
    ['ALLOW a PI who is not a member adds an extract', () => create(pi, 'related/rPI/extracts', 'c3', extract(PI)), 200],
    ['ALLOW an extract of exactly 1000 characters', () => create(mia, 'related/rPI/extracts', 'c4', extract(MIA, { text: 'x'.repeat(1000) })), 200],
    ['ALLOW anyone who sees the project reads its extracts', () => read(other, 'related/rPI/extracts'), 200],
    // ---------- extracts: create, refused ----------
    ['REFUSE an extract under a reference that does not exist', () => create(mia, 'related/nope/extracts', 'd1', extract(MIA)), 403],
    ['REFUSE an extract under a baseline that does not exist', () => create(mia, 'baselines/nope/extracts', 'd2', extract(MIA)), 403],
    ['REFUSE an empty extract', () => create(mia, 'related/rPI/extracts', 'd4', extract(MIA, { text: '' })), 403],
    ['REFUSE an extract of 1001 characters', () => create(mia, 'related/rPI/extracts', 'd5', extract(MIA, { text: 'x'.repeat(1001) })), 403],
    ['REFUSE an extract that is not text', () => create(mia, 'related/rPI/extracts', 'd6', extract(MIA, { text: 5 })), 403],
    ['REFUSE an extract with a field it does not have', () => create(mia, 'related/rPI/extracts', 'd7', extract(MIA, { page: 4 })), 403],
    ['REFUSE someone not on the project adds an extract', () => create(other, 'related/rPI/extracts', 'd8', extract(OTHER)), 403],
    ['REFUSE someone not on the project adds an extract under a baseline', () => create(other, 'baselines/bMia/extracts', 'd14', extract(OTHER)), 403],
    ['REFUSE an extract whose text is a list', () => create(mia, 'related/rPI/extracts', 'd15', extract(MIA, { text: ['an extract'] })), 403],
    ['REFUSE the adder of the reference, not on the project, adds an extract', () => create(adder, 'related/rAdd/extracts', 'd9', extract(ADDER)), 403],
    ['REFUSE an extract in someone else’s name', () => create(mia, 'related/rPI/extracts', 'd10', extract(MAX)), 403],
    ['REFUSE an extract whose at is not a number', () => create(mia, 'related/rPI/extracts', 'd11', extract(MIA, { at: 'now' })), 403],
    ['REFUSE an extract with no at', () => { const d = extract(MIA); delete d.at; return create(mia, 'related/rPI/extracts', 'd12', d); }, 403],
    ['REFUSE an extract with a name too long', () => create(mia, 'related/rPI/extracts', 'd13', extract(MIA, { by: { email: MIA, name: 'n'.repeat(201) } })), 403],

    // ---------- extracts: edit the text ----------
    ['ALLOW the writer of an extract under a baseline edits it', async () => { const p = await q('baselines/bMia', MIA); return patch(mia, p, { text: 'edited' }, ['text']); }, 200],
    ['ALLOW whoever added the reference, not on the project, edits an extract under it', async () => { const p = await q('related/rAdd', MIA); return patch(adder, p, { text: 'edited' }, ['text']); }, 200],
    ['ALLOW a PI edits an extract under a reference', async () => { const p = await q('related/rMia', MIA); return patch(pi, p, { text: 'edited' }, ['text']); }, 200],
    ['REFUSE an edit that leaves the text as it was', async () => { const p = await q('related/rPI', MIA); return patch(mia, p, { text: 'a word-for-word extract' }, ['text']); }, 403],
    ['REFUSE an edit whose text is a list', async () => { const p = await q('related/rPI', MIA); return patch(mia, p, { text: ['edited'] }, ['text']); }, 403],
    ['REFUSE an edit to empty text', async () => { const p = await q('related/rPI', MIA); return patch(mia, p, { text: '' }, ['text']); }, 403],
    ['REFUSE an edit to 1001 characters', async () => { const p = await q('related/rPI', MIA); return patch(mia, p, { text: 'x'.repeat(1001) }, ['text']); }, 403],
    ['REFUSE a text edit by someone not on the project, who is not the writer', async () => { const p = await q('related/rPI', MIA); return patch(other, p, { text: 'edited' }, ['text']); }, 403],
    ['REFUSE a text edit that also changes who wrote it', async () => { const p = await q('related/rPI', MIA); return patch(mia, p, { text: 'edited', by: by(MAX) }, ['text', 'by']); }, 403],
    ['REFUSE a text edit that also changes at', async () => { const p = await q('related/rPI', MIA); return patch(mia, p, { text: 'edited', at: 2 }, ['text', 'at']); }, 403],
    ['REFUSE changing who wrote an extract', async () => { const p = await q('related/rPI', MIA); return patch(mia, p, { by: by(MAX) }, ['by']); }, 403],
    ['REFUSE changing an extract’s at', async () => { const p = await q('related/rPI', MIA); return patch(mia, p, { at: 2 }, ['at']); }, 403],
    ['REFUSE a field an extract does not have', async () => { const p = await q('related/rPI', MIA); return patch(mia, p, { page: 4 }, ['page']); }, 403],

    // ---------- extracts: a member edits another's ----------
    ['ALLOW a member edits another person’s extract’s text', async () => { const p = await q('related/rPI', PI); return patch(max, p, { text: 'edited' }, ['text']); }, 200],
    ['ALLOW the writer edits their own', async () => { const p = await q('related/rPI', MIA); return patch(mia, p, { text: 'edited' }, ['text']); }, 200],
    // ---------- extracts: remove ----------
    ['ALLOW a member removes an extract', async () => { const p = await q('related/rPI', PI); return remove(mia, p); }, 200],
    ['ALLOW the writer removes their own', async () => { const p = await q('related/rPI', MIA); return remove(mia, p); }, 200],
    ['ALLOW a PI removes one', async () => { const p = await q('baselines/bMia', MIA); return remove(pi, p); }, 200],
    ['ALLOW whoever added the reference, not on the project, removes an extract under it', async () => { const p = await q('related/rAdd', MIA); return remove(adder, p); }, 200],
    ['REFUSE someone not on the project removes an extract', async () => { const p = await q('related/rPI', MIA); return remove(other, p); }, 403],
    ['REFUSE the adder of a different reference removes an extract', async () => { const p = await q('related/rPI', MIA); return remove(adder, p); }, 403],
    ['ALLOW a reference’s adder, not on the project, removes it with 25 extracts in one batch, extracts first', async () => {
      const ps = []; for (let i = 0; i < 25; i++) ps.push(await q('related/rAdd', i % 2 ? MIA : MAX));
      const s1 = await commit(adder, ps.map(p => ({ delete: name(p) })));
      if (s1 !== 200) return 'batch ' + s1;
      return remove(adder, 'related/rAdd');
    }, 200],
    ['ALLOW 450 extracts removed in one batch by the reference’s adder (the page’s most), then the reference', async () => {
      await S('related/rBig').set(ref(ADDER, { url: 'https://arxiv.org/abs/30' }));
      const ps = []; const w = db.bulkWriter();
      for (let i = 0; i < 450; i++) { const id = 'big' + i; ps.push('related/rBig/extracts/' + id); w.set(S('related/rBig/extracts/' + id), { text: 't' + i, by: by(i % 2 ? MIA : MAX), at: 1 }); }
      await w.close();
      const s1 = await commit(adder, ps.map(p => ({ delete: name(p) })));
      if (s1 !== 200) return 'batch ' + s1;
      return remove(adder, 'related/rBig');
    }, 200],
    ['REFUSE the same batch from someone not on the project', async () => {
      await S('related/rGone').set(ref(MIA, { url: 'https://arxiv.org/abs/20' }));
      const ps = []; for (let i = 0; i < 5; i++) ps.push(await q('related/rGone', MIA));
      return commit(other, ps.map(p => ({ delete: name(p) })));
    }, 403],
    // a writer who has left the project (not a member, not a PI, not the reference's adder)
    ['ALLOW a writer who is no longer on the project edits their own extract', async () => { const p = await q('related/rMia', OTHER); return patch(other, p, { text: 'edited' }, ['text']); }, 200],
    ['ALLOW a writer who is no longer on the project removes their own extract', async () => { const p = await q('related/rMia', OTHER); return remove(other, p); }, 200],
    ['REFUSE the same person edits someone else’s extract', async () => { const p = await q('related/rMia', MIA); return patch(other, p, { text: 'edited' }, ['text']); }, 403],
    ['ALLOW a reference with no extracts is removed as before', () => remove(pi, 'related/rNew2'), 200],
    ['REFUSE someone not on the project removes a reference as before', () => remove(other, 'related/rMia'), 403],
    // ---------- Who can do what: the table (settings/access) still gates every write and read ----------
    [null, async () => { await db.doc('settings/access').set({ pages: { projects: { view: 'everyone', edit: 'exec' } } }); await S('related/rLvl').set(ref(MIA, { url: 'https://arxiv.org/abs/40' })); }, null],
    ['REFUSE a member adds an extract when Projects’ Edit is for BOLD-exec', () => create(mia, 'related/rLvl/extracts', 'z1', extract(MIA)), 403],
    ['REFUSE a member sets a purpose then', () => patch(mia, 'related/rLvl', { purpose: 'uses' }, ['purpose']), 403],
    ['REFUSE a member edits an extract’s text then', async () => { const p = await q('related/rLvl', MIA); return patch(mia, p, { text: 'edited' }, ['text']); }, 403],
    ['REFUSE a member removes an extract then', async () => { const p = await q('related/rLvl', MIA); return remove(mia, p); }, 403],
    ['ALLOW a PI still adds one then', () => create(pi, 'related/rLvl/extracts', 'z2', extract(PI)), 200],
    [null, async () => { await db.doc('settings/access').set({ pages: { projects: { view: 'exec', edit: 'everyone' } } }); }, null],
    ['REFUSE someone who cannot see the project reads its extracts', () => read(other, 'related/rLvl/extracts'), 403],
    ['ALLOW its member reads them all the same', () => read(mia, 'related/rLvl/extracts'), 200],
    ['REFUSE someone who cannot see the project reads a baseline’s extracts', () => read(other, 'baselines/bMia/extracts'), 403],
    ['ALLOW its member reads a baseline’s extracts', () => read(mia, 'baselines/bMia/extracts'), 200],
  ];

  let failed = 0, count = 0;
  for (const [title, go, want] of cases) {
    if (want === null) { await go(); continue; }   // a step: it changes the Who can do what table, nothing is asserted
    const got = await go(); count++;
    if (got !== want) { failed++; console.error('FAIL', title, '| wanted', want, 'got', got); } else console.log('ok  ', title);
  }
  return { count, failed };
}

run().then(r => {
  assert.equal(r.failed, 0);
  console.log(`extracts rules: all ${r.count} cases as expected`);
  process.exit(0);
}).catch(e => { console.error(e); process.exit(1); });
