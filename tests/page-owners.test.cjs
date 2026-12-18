// Who owns each page (functions/page-owners.js) and who's asked to review a change to it (functions/page-owner-jobs.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../functions/page-owners');
const B = require('../functions/branches');
const accessLib = require('../functions/access');
const Jobs = require('../functions/page-owner-jobs');
const P = (id) => ({ slackId: id, name: id });

test('a page has its own owner, or its section’s, or the site’s', () => {
  const o = { site: P('UANN'), 'set:guides': P('UBOB'), 'guides/latex': P('UCAT') };
  assert.equal(O.ownerOf(o, 'guides/latex', 'guides').owner.name, 'UCAT');
  assert.equal(O.ownerOf(o, 'guides/slurm', 'guides').owner.name, 'UBOB');
  assert.equal(O.ownerOf(o, 'page:events.html', 'events').owner.name, 'UANN');
  assert.equal(O.ownerOf(o, 'page:index.html', '').key, 'site');
  assert.equal(O.ownerOf({}, 'page:index.html', ''), null);
  assert.equal(O.ownerOf({}, 'constructor', ''), null);
  assert.equal(O.fileKey('boldiquette.html'), 'handbook/boldiquette');
});

const FILES = [
  { page: 'events.html', area: 'events', files: ['src/pages/collections.njk', 'src/assets/js/pages/list.js', 'src/assets/js/lists/events.js'] },
  { page: 'how-to.html', area: 'guides', files: ['src/pages/collections.njk', 'src/assets/js/pages/list.js'] },
  { page: 'people.html', area: 'people', files: ['src/pages/people.html', 'src/assets/js/pages/people.js'] },
];
test('a pull request’s files are their pages’; one that pages of several sections share is nobody’s', () => {
  const of = (...f) => O.pagesOfFiles(f, FILES).map((p) => p.page);
  assert.deepEqual(of('src/assets/js/pages/people.js', 'src/pages/people.html'), ['people.html']);
  assert.deepEqual(of('src/assets/js/lists/events.js'), ['events.html']);
  assert.deepEqual(of('src/assets/js/pages/list.js', 'functions/index.js'), []);
});

// A pretend Firestore: documents by path, and the two queries these make.
function fake(docs, o = {}){
  const ref = (path) => ({ path, id: path.split('/').pop(), get: async () => snap(path),
    set: async (d, m) => { docs[path] = m && m.merge ? { ...docs[path], ...d } : structuredClone(d); }, update: async (d) => { docs[path] = { ...docs[path], ...d }; } });
  const snap = (path) => ({ exists: path in docs, id: path.split('/').pop(), ref: ref(path), data: () => structuredClone(docs[path]) });
  const under = (c, f) => Object.keys(docs).filter((p) => p.startsWith(c + '/') && f(docs[p])).map(snap);
  const query = (found) => ({ limit: () => query(found), get: async () => ({ empty: !found().length, docs: found() }) });
  const db = { doc: ref, collection: (c) => ({ doc: (id) => ref(c + '/' + id),
    where: (k, op, v) => query(() => under(c, (d) => (op === 'in' ? v.includes(d[k]) : d[k] === v))) }),
    runTransaction: (f) => f({ get: (r) => r.get(), set: (r, d, m) => r.set(d, m), update: (r, d) => r.update(d) }) };
  const sent = [], calls = [];
  const groups = { 'pi@x': 'exec', 'ann@x': 'internal', 'bob@x': 'internal', 'pan@x': 'pan' };
  const j = Jobs({ db, accessLib, branchLib: B, org: 'org', siteUrl: 'https://x/', isFullWrite: async (e) => e === 'pi@x', access: { groupFor: async (e) => groups[e] || 'pan' },
    logger: { warn: (m, x) => { if (!o.warns) throw new Error(m + ' ' + x.error); o.warns.push(x); } }, deliver: async (to, n) => { sent.push({ to, ...n }); },
    githubApp: async (method, path, body) => { calls.push({ method, path, body }); return o.github(method, path, body); },
    fetchImpl: async () => ({ ok: true, json: async () => ({ pages: FILES }) }) });
  return { j, docs, sent, calls };
}
const PEOPLE = { 'people/1': { slackId: 'UPI', email: 'pi@x', name: 'Pi' }, 'people/2': { slackId: 'UANN', email: 'ann@x', name: 'Ann' },
  'people/3': { slackId: 'UBOB', email: 'bob@x', name: 'Bob' }, 'people/4': { slackId: 'UPAN', email: 'pan@x', name: 'Pan' } };

test('a proposed change’s reviewers are its pages’ owners, once each, never who committed to it or can’t decide it', async () => {
  const f = fake({ ...PEOPLE, 'settings/pageOwners': { owners: { site: P('UANN'), 'skills/a': P('UBOB'), 'skills/gone': P('UGONE') } } });
  const of = async (pages, by) => (await f.j.forBranch({ pages, contributors: by })).map((x) => [x.name, x.pages]);
  assert.deepEqual(await of(['guides/x', 'skills/a', 'guides/y'], ['pi@x']), [['Ann', ['guides/x', 'guides/y']], ['Bob', ['skills/a']]]);
  assert.deepEqual(await of(['skills/a'], ['bob@x']), [], 'their own change');
  assert.deepEqual(await of(['skills/gone'], ['pi@x']), [['Ann', ['skills/gone']]], 'the owner has left: the next one');
  assert.deepEqual(await of(['handbook/boldiquette'], ['bob@x']), [], 'the BOLDiquette takes a PI or admin');
});

test('setting an owner: someone who can review it, a page that’s there; what’s open is theirs to review too', async () => {
  const f = fake({ ...PEOPLE, 'guides/x': { title: 'X' }, 'branches/b1': { status: 'open', pages: ['guides/x'], contributors: ['bob@x'] }, 'branches/b2': { status: 'accepted', pages: ['guides/x'], contributors: ['bob@x'] } });
  const no = (key, id, re) => assert.rejects(f.j.set(key, id, 'pi@x'), re);
  await no('guides/nope', 'UANN', /isn’t there/);
  await no('set:nope', 'UANN', /isn’t there/);
  await no('page:boldiquette.html', 'UPI', /isn’t there/);
  await no('projects/x', 'UANN', /isn’t there/);
  await no('guides/x', 'UPAN', /couldn’t review it/);
  await no('set:boldiquette', 'UANN', /couldn’t review it/);
  await no('guides/x', 'UGONE', /aren’t in BOLD/);
  await no('site', '', /needs an owner/);
  await f.j.set('set:guides', 'UANN', 'pi@x');
  assert.deepEqual(f.docs['branches/b1'].owners.map((x) => x.name), ['Ann']);
  assert.equal(f.docs['branches/b2'].owners, undefined);
  await f.j.set('set:guides', '', 'pi@x');
  assert.deepEqual(f.docs['branches/b1'].owners, []);
});

test('a new pull request’s owners are asked on GitHub, once; without an account there, on BOLD.OS', async () => {
  const pr = (number, over) => ({ number, title: 'T' + number, html_url: 'u' + number, draft: false, created_at: '2026-12-19T00:00:00Z', head: { sha: 's1' }, user: { login: 'someone' }, ...over });
  let open = [];
  const files = { 1: ['src/pages/people.html'], 2: ['src/assets/js/lists/events.js'], 3: ['src/pages/people.html'], 4: ['src/pages/people.html'], 5: ['src/pages/people.html'] };
  const f = fake({ ...PEOPLE, 'githubLinks/ann@x': { github: 'Ann-gh' }, 'settings/pageOwners': { updatedAt: 1, owners: { 'set:people': P('UANN'), 'set:events': P('UBOB') } } },
    { github: (m, path) => (m === 'POST' ? {} : /files/.test(path) ? files[/pulls\/(\d+)/.exec(path)[1]].map((filename) => ({ filename })) : open) });
  await f.j.pulls();
  assert.equal(f.calls.length, 0, 'the first look only says from when');
  f.docs['settings/pageOwnerPulls'].from = Date.parse('2026-12-18T00:00:00Z');
  open = [pr(1), pr(2), pr(3, { draft: true }), pr(4, { created_at: '2026-12-01T00:00:00Z' }), pr(5, { user: { login: 'ann-GH' } })];
  await f.j.pulls();
  const asked = () => f.calls.filter((c) => c.method === 'POST').map((c) => [c.path, c.body.reviewers]);
  assert.deepEqual(asked(), [['/repos/org/bold-os/pulls/1/requested_reviewers', ['Ann-gh']]]);
  assert.deepEqual(f.sent.map((x) => [x.to, x.href]), [[['bob@x'], 'u2']]);
  open[0].head.sha = 's2';
  await f.j.pulls();
  assert.equal(asked().length, 1, 'not again after another commit');
});
