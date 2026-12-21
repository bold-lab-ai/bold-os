// Who owns each page (functions/page-owners.js) and who's asked to review a change to it (functions/page-owner-jobs.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const O = require('../functions/page-owners');
const B = require('../functions/branches');
const accessLib = require('../functions/access');
const Jobs = require('../functions/page-owner-jobs');
const P = (...ids) => ids.map((id) => ({ slackId: id, name: id }));

test('a page has its own owners, or its section’s, or the site’s', () => {
  const o = { site: P('UANN'), 'set:guides': P('UBOB'), 'guides/latex': P('UCAT') };
  assert.equal(O.ownersOf(o, 'guides/latex', 'guides').owners[0].name, 'UCAT');
  assert.equal(O.ownersOf(o, 'guides/slurm', 'guides').owners[0].name, 'UBOB');
  assert.equal(O.ownersOf(o, 'page:events.html', 'events').owners[0].name, 'UANN');
  assert.equal(O.ownersOf(o, 'page:index.html', '').key, 'site');
  assert.equal(O.ownersOf({}, 'page:index.html', ''), null);
  assert.equal(O.ownersOf({}, 'constructor', ''), null);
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
  const j = Jobs({ db, accessLib, branchLib: B, org: 'org', siteUrl: 'https://x/', isFullWrite: async (e) => e === 'pi@x', access: { groupFor: async (e) => groups[e] || 'pan', can: async (e) => e !== 'pan@x' },
    logger: { warn: (m, x) => { if (!o.warns) throw new Error(m + ' ' + x.error); o.warns.push(x); } }, projectCards: async (pid) => (o.cards || {})[pid] || [], projectIdOf: (d, id) => d.projectId || id, isPastPaper: () => false, deliver: async (to, n) => { sent.push({ to, ...n }); },
    githubApp: async (method, path, body) => { calls.push({ method, path, body }); return o.github(method, path, body); },
    fetchImpl: async () => ({ ok: true, json: async () => ({ pages: FILES }) }) });
  return { j, docs, sent, calls };
}
const PEOPLE = { 'people/1': { slackId: 'UPI', email: 'pi@x', name: 'Pi' }, 'people/2': { slackId: 'UANN', email: 'ann@x', name: 'Ann' },
  'people/3': { slackId: 'UBOB', email: 'bob@x', name: 'Bob' }, 'people/4': { slackId: 'UPAN', email: 'pan@x', name: 'Pan' } };

test('a proposed change’s reviewers are its pages’ owners, once each, never who committed to it or can’t decide it', async () => {
  const f = fake({ ...PEOPLE, 'settings/pageOwners': { owners: { site: P('UANN'), 'skills/a': P('UBOB'), 'skills/gone': P('UGONE'), 'skills/two': P('UANN', 'UBOB', 'UPI') } } });
  const of = async (pages, by) => (await f.j.forBranch({ pages, contributors: by })).map((x) => [x.name, x.pages]);
  assert.deepEqual(await of(['guides/x', 'skills/a', 'guides/y'], ['pi@x']), [['Ann', ['guides/x', 'guides/y']], ['Bob', ['skills/a']]]);
  assert.deepEqual(await of(['skills/a'], ['bob@x']), [], 'their own change');
  assert.deepEqual(await of(['skills/two'], ['bob@x']), [['Ann', ['skills/two']], ['Pi', ['skills/two']]], 'every owner but who made it');
  assert.deepEqual(await of(['skills/gone'], ['pi@x']), [['Ann', ['skills/gone']]], 'the owner has left: the next one');
  assert.deepEqual(await of(['handbook/boldiquette'], ['bob@x']), [], 'the BOLDiquette takes a PI or admin');
});

test('setting an owner: someone who can review it, a page that’s there; what’s open is theirs to review too', async () => {
  const f = fake({ ...PEOPLE, 'guides/x': { title: 'X' }, 'branches/b1': { status: 'open', pages: ['guides/x'], contributors: ['bob@x'] }, 'branches/b2': { status: 'accepted', pages: ['guides/x'], contributors: ['bob@x'] } });
  const no = (key, id, re) => assert.rejects(f.j.set(key, id ? [id] : [], 'pi@x'), re);
  await no('guides/nope', 'UANN', /isn’t there/);
  await no('set:nope', 'UANN', /isn’t there/);
  await no('page:boldiquette.html', 'UPI', /isn’t there/);
  await no('projects/x', 'UANN', /isn’t there/);
  await no('guides/x', 'UPAN', /couldn’t review it/);
  await no('set:boldiquette', 'UANN', /couldn’t review it/);
  await no('guides/x', 'UGONE', /aren’t in BOLD/);
  await f.j.set('set:guides', ['UANN'], 'pi@x');
  assert.deepEqual(f.docs['branches/b1'].owners.map((x) => x.name), ['Ann']);
  assert.equal(f.docs['branches/b2'].owners, undefined);
  await f.j.set('set:guides', [], 'pi@x');
  assert.deepEqual(f.docs['branches/b1'].owners, []);
  await f.j.set('site', ['UANN'], 'pi@x');
  await f.j.set('site', [], 'pi@x');
  assert.deepEqual(f.docs['settings/pageOwners'].owners, {}, 'nobody, as it starts');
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

test('claiming: a page with no owner of its own, by someone who could review it; its own owner hands it over', async () => {
  const f = fake({ ...PEOPLE, 'guides/x': {}, 'settings/pageOwners': { owners: { site: P('UPI'), 'guides/x': P('UGONE') } } }), no = (p, re) => assert.rejects(p, re);
  const claim = (key, by) => f.j.set(key, [], by, { full: false, claim: true }), hand = (key, ids, by) => f.j.set(key, ids, by, { full: false });
  await no(claim('page:people.html', 'pan@x'), /You can’t own it/);
  await no(claim('handbook/boldiquette', 'ann@x'), /isn’t there|can’t own it/);
  await no(claim('set:guides', 'ann@x'), /isn’t there/);
  await no(claim('site', 'ann@x'), /isn’t there/);
  await claim('page:people.html', 'ann@x');
  await claim('guides/x', 'ann@x');   // its owner has left
  const of = (k) => (f.docs['settings/pageOwners'].owners[k] || []).map((o) => o.name).join();
  assert.equal(of('page:people.html'), 'Ann'); assert.equal(of('guides/x'), 'Ann');
  await no(hand('page:people.html', ['UBOB'], 'bob@x'), /Only its own owners/);
  await no(hand('page:events.html', ['UBOB'], 'bob@x'), /Only its own owner/);
  const r = await claim('page:people.html', 'bob@x');
  assert.equal(of('page:people.html'), 'Ann,Bob', 'beside whoever owns it');
  assert.deepEqual([r.added.map((p) => p.name), r.had.map((p) => p.name)], [['Bob'], ['Ann']]);
  assert.deepEqual((await claim('page:people.html', 'bob@x')).added, [], 'once');
  await hand('page:people.html', ['UBOB', 'UPI'], 'bob@x');
  assert.equal(of('page:people.html'), 'Bob,Pi');
  await hand('page:people.html', [], 'bob@x');
  assert.equal(of('page:people.html'), '');
});

test('the page at an address: a document’s own, a page of the site’s, or none where a thing has people of its own', () => {
  const T = require('../functions/monitor-things');
  const at = (u) => { const x = new URL(u, 'https://x.io/bold-os/'), p = O.pageAt(x.pathname, T.parse(T.pageThing(x.pathname, x.search, x.hash)), 'a'); return p && p.key; };
  assert.equal(at('guide.html?guide=latex'), 'guides/latex');
  assert.equal(at('prompt.html?prompt=home-letter'), 'skills/home-letter');
  assert.equal(at('boldiquette.html#access'), 'handbook/boldiquette');
  assert.equal(at('get-started.html'), 'guides/get-started-at-bold');
  assert.equal(at('cluster.html?id=big'), 'list_clusters/big');
  assert.equal(at('project.html#id=p1&board=b'), 'projects/p1');
  assert.equal(at('problem.html?problem=ak-1'), 'problemBank/ak-1');
  assert.equal(at('./'), 'page:index.html');
  assert.equal(at('people'), 'page:people.html');
  assert.equal(at('settings.html'), 'page:settings.html');
  for (const u of ['person.html?id=U1', 'event.html?event=x', 'skill.html?new']) assert.equal(at(u), null, u);
});

test('a project or a problem is its submitter’s, until someone is set; they add others, and nobody claims it from them', async () => {
  const cards = { p1: [{ data: { submittedBy: { email: 'Pan@x' } } }, { data: { submittedBy: { email: 'bob@x' } } }], p2: [{ data: { submittedBy: { email: 'left@x' } } }] };
  const f = fake({ ...PEOPLE, 'problemBank/ak-1': { createdBy: 'ann@x', owner_id: 'UBOB' }, 'problemBank/ak-2': { createdBy: 'left@x', owner_id: 'UBOB' }, 'projectWorkspaces/p1': { members: ['pan@x'] } }, { cards });
  const of = async (key) => (await f.j.ownersOf(await f.j.withDefault((await f.j.read()).owners, key), [{ key, area: 'a' }])).map((x) => x.name).join();
  assert.equal(await of('projects/p1'), 'Pan', 'the first card’s, whatever their group');
  assert.equal(await of('problemBank/ak-1'), 'Ann');
  assert.equal(await of('problemBank/ak-2'), 'Bob', 'who defines it, once whoever added it has left');
  assert.equal(await of('projects/p2'), '');
  const set = (key, ids, by, o) => f.j.set(key, ids, by, { full: false, ...o });
  await assert.rejects(set('projects/p1', [], 'ann@x', { claim: true }), /Pan owns it/);
  await assert.rejects(set('projects/p1', ['UANN'], 'ann@x'), /Only its own owners/);
  await assert.rejects(set('projects/nope', ['UANN'], 'ann@x', { full: true }), /isn’t there/);
  const r = await set('projects/p1', ['UPAN', 'UANN'], 'pan@x');
  assert.deepEqual(r.added.map((p) => p.name), ['Ann']);
  assert.equal(await of('projects/p1'), 'Pan,Ann');
  await set('projects/p1', [], 'ann@x');
  assert.equal(await of('projects/p1'), 'Pan', 'back to whoever submitted it');
  await set('projects/p2', [], 'ann@x', { claim: true });
  assert.equal(await of('projects/p2'), 'Ann');
  assert.deepEqual([await f.j.sees('pan@x', 'projects/p1'), await f.j.sees('pan@x', 'projects/p2'), await f.j.sees('pan@x', 'problemBank/ak-1'), await f.j.sees('pan@x', 'page:people.html')], [true, false, false, true]);
});
