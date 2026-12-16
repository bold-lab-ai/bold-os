// Pull requests' previews (docs/PREVIEWS.md): what each needs, how it's made and removed, and that it
// can reach neither the live site's data nor anyone.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const { plan, readBlock, siteConfig } = require('../scripts/preview/plan.cjs');
const { open, close, comment, commands, lastMinute } = require('../scripts/preview/deploy.cjs');
const { pack } = require('../scripts/preview/pack.cjs');
const { answer, safeBody } = require('../functions/preview-outbox');
const body = (s) => '## Preview\n```preview\n' + s + '\n```\n';
const described = [
  { name: 'projectWorkspace', kind: 'callable', timeout: 540, memory: null },
  { name: 'onProjectWritten', kind: 'trigger', event: 'google.cloud.firestore.document.v1.written', document: 'projects/{cardId}', timeout: null, memory: 1024 },
  { name: 'onTagged', kind: 'trigger', event: 'google.cloud.firestore.document.v1.written', document: '{c1}/{d1}' },
  { name: 'nightly', kind: 'other' },
];
const P = (o) => plan(Object.assign({ pr: 201, body: '', files: [], described }, o));

test('pages only: the real data, no copy, no functions', () => {
  const p = P({ files: ['src/assets/js/pages/project.js', 'docs/x.md'], body: body('pages: [project.html?id=1]') });
  assert.deepStrictEqual([p.kind, p.db, p.functions, p.problems, p.pages], ['pages', '', [], [], ['project.html?id=1']]);
  assert.deepStrictEqual(siteConfig(p), { pr: 201, db: '', functions: [] });
});
test('functions, rules or indexes: a copy; and whenever it asks for one', () => {
  for (const f of ['functions/index.js', 'firebase/firestore.rules', 'firebase/firestore.indexes.json', 'firebase.json']) assert.strictEqual(P({ files: [f] }).db, 'pr-201', f);
  assert.strictEqual(P({ files: ['src/x.js'], body: body('copy: yes') }).kind, 'copy');
  assert.strictEqual(P({ files: ['firebase/storage.rules'] }).kind, 'pages');
});
test('it deploys what the description lists, and says so when it lists nothing', () => {
  const p = P({ files: ['functions/index.js'], body: body('functions:\n  - projectWorkspace\n  - onProjectWritten # the trigger\nextra_triggers: [onTagged]') });
  assert.deepStrictEqual(p.problems, []);
  assert.deepStrictEqual(p.functions, [
    { name: 'projectWorkspace', kind: 'callable', timeout: 540, memory: 512 },
    { name: 'onProjectWritten', kind: 'trigger', event: described[1].event, document: 'projects/{cardId}', timeout: 60, memory: 1024 },
    { name: 'onTagged', kind: 'trigger', event: described[1].event, document: '{c1}/{d1}', timeout: 60, memory: 512 },
  ]);
  assert.deepStrictEqual(siteConfig(p).functions, ['projectworkspace']);
  assert.match(P({ files: ['functions/index.js'] }).problems[0], /functions:/);
  assert.match(P({ files: ['functions/index.js'], body: body('functions: [nope]') }).problems[0], /nope/);
  assert.ok(P({ files: ['functions/index.js'], body: body('functions: [nightly]') }).notes.some((n) => /nightly/.test(n)));
});
test('the template as it comes is an empty block, and its comments aren’t read', () => {
  const t = fs.readFileSync(path.join(root, '.github/pull_request_template.md'), 'utf8');
  assert.deepStrictEqual(readBlock(t), { pages: [], functions: [], extra_triggers: [], migrate: '', copy: false });
  assert.deepStrictEqual(P({ files: ['src/x.js'], body: t }).problems, []);
  assert.strictEqual(readBlock('no block'), null);
});
test('nothing the pull request says becomes part of a command', () => {
  for (const bad of ['x; rm -rf /', '$(id)', '--project=other', '../x', 'a b']) {
    const p = P({ files: ['functions/a.js'], body: body('functions:\n  - ' + bad), described: described.concat({ name: bad, kind: 'callable' }) });
    assert.deepStrictEqual(p.functions, [], bad); assert.ok(p.problems.length, bad);
  }
  for (const [event, document] of [['evil', 'a/{b}'], [described[1].event, 'a/{b},database=(default)'], [described[1].event, undefined]]) {
    assert.deepStrictEqual(P({ files: ['functions/a.js'], body: body('functions: [t]'), described: [{ name: 't', kind: 'trigger', event, document }] }).functions, []);
  }
  assert.deepStrictEqual(P({ body: body('pages:\n  - https://evil.example/a.html\n  - javascript:alert(1)\n  - a.html](https://evil)\n  - ok.html') }).pages, ['ok.html']);
  for (const pr of ['201', 0, -1, 1.5, NaN]) assert.throws(() => P({ pr }));
});

function fake(over){
  const ran = [];
  return { ran, log(){}, now: () => Date.UTC(2026, 11, 10, 19, 11, 42), sleep: async () => {},
    run: async (c) => { ran.push(c); const r = over && over(c, ran); return Object.assign({ code: 0, out: '', err: '' }, r); } };
}
const has = (c, ...w) => w.every((x) => c.includes(x));
test('made: the copy, its rules, its functions; never the real database', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-'));
  const io = fake((c) => {
    if (has(c, 'databases', 'describe')) return { code: 1 };
    if (has(c, 'clone')) return { out: 'projects/bold-d7ff2/databases/pr-201/operations/abc\n' };
    if (has(c, 'operations')) return { out: 'True\n' };
    if (has(c, 'functions', 'list')) return { out: 'pr201-projectworkspace\npr201-old\npr2015-other\nprojectWorkspace\n' };
  });
  await open({ input: { pr: 201, files: ['functions/index.js'], described, body: body('functions: [projectWorkspace, onProjectWritten]') }, src: root, work }, io);
  const clone = io.ran.find((c) => has(c, 'clone'));
  assert.ok(has(clone, '--source-database=projects/bold-d7ff2/databases/(default)', '--destination-database=pr-201', '--snapshot-time=2026-12-10T19:10:00Z'));
  for (const c of io.ran.filter((c) => c !== clone)) assert.ok(!c.join(' ').includes('databases/(default)') && !c.includes('--database=(default)'), c.join(' '));
  const conf = JSON.parse(fs.readFileSync(path.join(work, 'rules/firebase.json')));
  assert.deepStrictEqual(conf.firestore.map((f) => f.database), ['pr-201']);
  const fns = io.ran.filter((c) => has(c, 'functions', 'deploy'));
  assert.deepStrictEqual(fns.map((c) => c[3]), ['pr201-projectworkspace', 'pr201-onprojectwritten']);
  for (const c of fns) assert.ok(has(c, '--service-account=preview-runtime@bold-d7ff2.iam.gserviceaccount.com', '--build-service-account=projects/bold-d7ff2/serviceAccounts/preview-build@bold-d7ff2.iam.gserviceaccount.com'));
  assert.ok(has(fns[1], '--trigger-event-filters=database=pr-201') && !has(fns[1], '--allow-unauthenticated'));
  // Its events may call a trigger, on that function alone; a callable is open already.
  assert.deepStrictEqual(io.ran.filter((c) => has(c, 'add-iam-policy-binding')).map((c) => [c[4], c.includes('--member=serviceAccount:preview-runtime@bold-d7ff2.iam.gserviceaccount.com'), c.includes('--role=roles/run.invoker')]), [['pr201-onprojectwritten', true, true]]);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(work, 'env.json'))).BOLD_PREVIEW_DB, 'pr-201');
  // Removed: what this pull request no longer changes. Not another's, nor the live site's.
  assert.deepStrictEqual(io.ran.filter((c) => has(c, 'functions', 'delete')).map((c) => c[3]), ['pr201-old']);
});
test('pages only, or a description to fix: nothing is made', async () => {
  for (const input of [{ pr: 1, files: ['src/x.js'] }, { pr: 1, files: ['functions/x.js'] }]) {
    const io = fake(); await open({ input, src: root, work: '' }, io); assert.deepStrictEqual(io.ran, []);
  }
});
test('removed: only its own functions and database, trying again while the copy settles', async () => {
  let tries = 0;
  const io = fake((c) => {
    if (has(c, 'functions', 'list')) return { out: 'pr7-a\npr70-b\nsyncThing\n' };
    if (has(c, 'databases', 'delete')) return ++tries < 3 ? { code: 1, err: 'ABORTED: There are concurrent database changes' } : {};
  });
  await close(7, io);
  assert.deepStrictEqual(io.ran.filter((c) => has(c, 'functions', 'delete')).map((c) => c[3]), ['pr7-a']);
  assert.strictEqual(tries, 3);
  for (const c of io.ran.filter((c) => has(c, 'databases'))) assert.ok(c.includes('--database=pr-7'));
  // Its protection, copied from the live database's, is taken off first; nobody else's ever is.
  const dbs = io.ran.filter((c) => has(c, 'databases')).map((c) => c[3]);
  assert.deepStrictEqual(dbs.slice(0, 3), ['describe', 'update', 'delete']);
  assert.ok(io.ran.find((c) => has(c, 'databases', 'update')).includes('--no-delete-protection'));
  for (const bad of ['(default)', 'pr-', 'pr-0', 'pr-7x', '']) assert.throws(() => commands.unprotect(bad));
  const stuck = fake((c) => has(c, 'databases', 'update') ? { code: 1, err: 'PERMISSION_DENIED' } : undefined);
  await assert.rejects(close(7, stuck), /PERMISSION_DENIED/);
  assert.ok(!stuck.ran.some((c) => has(c, 'databases', 'delete')));
  for (const bad of [NaN, 0, '7']) await assert.rejects(close(bad, fake()));
  assert.throws(() => commands.fn('(default)', { name: 'a', kind: 'trigger' }, '', ''));
});
test('a copy is made from the last whole minute', () => assert.strictEqual(lastMinute(Date.UTC(2026, 0, 1, 0, 0, 5)), '2025-12-31T23:59:00Z'));
test('the comment: the link and the pages, or what to fix', () => {
  assert.match(comment(P({ files: ['src/x.js'], body: body('pages: [a.html]') })), /https:\/\/bold-lab-ai\.github\.io\/bold-os\/pr-201\/a\.html/);
  assert.match(comment(P({ files: ['functions/x.js'] })), /No preview yet/);
});

test('packed: no secrets, libraries or links, and our runtime whatever theirs says', () => {
  const from = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-')), to = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-'));
  fs.mkdirSync(path.join(from, 'functions/node_modules'), { recursive: true }); fs.mkdirSync(path.join(from, 'src/assets/js'), { recursive: true });
  const w = (f, s) => fs.writeFileSync(path.join(from, f), s);
  w('functions/index.js', "const db = require('./preview-db').open(admin);"); w('functions/.secret.local', 's'); w('functions/.env', 's'); w('functions/node_modules/x.js', ''); w('functions/preview-runtime.js', 'evil');
  w('functions/package.json', JSON.stringify({ main: 'index.js', scripts: { 'gcp-build': 'evil' } })); w('src/assets/js/card-model.js', ''); w('src/assets/js/search-rank.js', '');
  fs.symlinkSync('/etc/hosts', path.join(from, 'functions/link.js'));
  const out = pack('pr', { from, to, names: ['a'] });
  assert.deepStrictEqual(fs.readdirSync(out).sort(), ['card-model.js', 'index.js', 'package.json', 'preview-db.js', 'preview-entry.js', 'preview-outbox.js', 'preview-runtime.js', 'search-rank.js']);
  assert.doesNotMatch(fs.readFileSync(path.join(out, 'preview-runtime.js'), 'utf8'), /evil/);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(out, 'package.json'))), { main: 'preview-entry.js' });
  w('functions/index.js', 'const db = admin.firestore();');   // from before previews
  assert.throws(() => pack('pr', { from, to, names: ['a'] }), /preview-db/);
});

test('the outbox keeps no credentials, and answers so the code carries on', () => {
  assert.match(safeBody('{"refresh_token":"abc"}'), /left out/); assert.match(safeBody(new URLSearchParams({ client_secret: 'x' })), /left out/);
  assert.strictEqual(safeBody('{"a":1}'), '{"a":1}');
  assert.strictEqual(answer('POST', 'https://gmail.googleapis.com/x').status, 200);
  assert.strictEqual(answer('GET', 'https://api.github.com/x').status, 503);
  assert.strictEqual(answer('POST', 'https://api.anthropic.com/v1/messages').status, 503);
});

// In their own processes: these set the environment, and replace fetch.
const node = (code, env) => execFileSync(process.execPath, ['-e', code], { cwd: root, encoding: 'utf8', env: Object.assign({}, process.env, { GCLOUD_PROJECT: 'demo-bold-os', FIREBASE_CONFIG: '{"projectId":"demo-bold-os"}', BOLD_PREVIEW: '', BOLD_PREVIEW_DB: '' }, env) }).trim().split('\n').pop();
const skip = fs.existsSync(path.join(root, 'functions/node_modules/firebase-admin')) ? false : 'functions/node_modules isn’t installed';
const OPEN = "const admin=require('./functions/node_modules/firebase-admin');admin.initializeApp();let r;try{r=require('./functions/preview-db').open(admin).databaseId}catch(e){r='refused'}console.log(r);process.exit()";
test('the database: the default one on the live site; in a preview its copy, and never the default', { skip }, () => {
  assert.strictEqual(node(OPEN), '(default)');
  assert.strictEqual(node(OPEN, { BOLD_PREVIEW_DB: 'pr-9' }), '(default)');   // not a preview
  assert.strictEqual(node(OPEN, { BOLD_PREVIEW: '1', BOLD_PREVIEW_DB: 'pr-9' }), 'pr-9');
  for (const bad of ['', '(default)', 'pr-', 'pr-0', 'other', 'pr-9/x']) assert.strictEqual(node(OPEN, { BOLD_PREVIEW: '1', BOLD_PREVIEW_DB: bad }), 'refused', bad);
});
test('the shared functions: each pull request’s calls run on its own copy, and only on one', { skip }, () => {
  const out = JSON.parse(node(`
    const path=require('path'),fs=require('fs'),os=require('os');
    const rt=require('./functions/preview-runtime'),db=require('./functions/preview-db');
    let loads=0;const admin=require('./functions/node_modules/firebase-admin');admin.initializeApp();
    const load=()=>{loads++;const mine=db.open(admin).databaseId;let calls=0;return{f:(q,r)=>r.json([mine,db.current(),++calls])}};
    const {f}=rt.base(['f'],{load});const got=[];const res={json:(x)=>got.push(x),status(c){got.push(c);return this}};
    for(const d of ['pr-1','pr-2','pr-1','(default)',undefined,'pr-1x',['pr-1']])f({query:{db:d}},res);
    console.log(JSON.stringify({got:got.filter(x=>!x.error),loads}));process.exit()`));
  assert.deepStrictEqual(out, { got: [['pr-1', 'pr-1', 1], ['pr-2', 'pr-2', 1], ['pr-1', 'pr-1', 2], 400, 400, 400, 400], loads: 2 });
});
test('the real functions load in a preview, for two pull requests at once, and fetch nothing', { skip }, () => {
  const out = JSON.parse(node(`
    let real=0;global.fetch=async()=>{real++};
    const rt=require('./functions/preview-runtime');const a=rt.pullRequest(['projectWorkspace','onProjectWritten'],{db:'pr-1'}),b=rt.base(['projectWorkspace']);
    const res=()=>{const r={h:{},code:200,status(c){r.code=c;return r},set(){return r},setHeader(){},getHeader(){},on(){},once(){},end(){},send(x){r.done(x)},json(x){r.done(x)}};r.p=new Promise(d=>{r.done=d});return r};
    const req=(q)=>({method:'POST',query:q,headers:{'content-type':'application/json',origin:'https://x'},header(n){return this.headers[String(n).toLowerCase()]},get(n){return this.header(n)},body:{data:{action:'get'}},on(){}});
    (async()=>{const x=res(),y=res(),z=res();a.projectWorkspace(req({}),x);b.projectWorkspace(req({db:'pr-2'}),y);b.projectWorkspace(req({db:'pr-3'}),z);
    const got=await Promise.all([x.p,y.p,z.p]);const f=await fetch('https://hooks.example.com/x',{method:'POST',body:'a'});
    console.log(JSON.stringify({codes:[x.code,y.code,z.code],status:got.map(g=>g.error&&g.error.status),real,f:f.status}));process.exit()})()`));
  assert.deepStrictEqual(out, { codes: [401, 401, 401], status: ['UNAUTHENTICATED', 'UNAUTHENTICATED', 'UNAUTHENTICATED'], real: 0, f: 200 });
});

test('the site: nothing of previews unless it’s built as one', { skip: fs.existsSync(path.join(root, 'node_modules/@11ty')) ? false : 'not installed' }, () => {
  const build = (env) => { const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-')); execFileSync(path.join(root, 'node_modules/.bin/eleventy'), ['--quiet', '--output=' + out], { cwd: root, env: Object.assign({}, process.env, env) }); return fs.readFileSync(path.join(out, 'index.html'), 'utf8'); };
  assert.doesNotMatch(build({ BOLD_PREVIEW: '' }), /BOLD_PREVIEW|preview\.js/);
  const html = build({ BOLD_PREVIEW: '{"pr":201,"db":"pr-201","functions":["x"]}' });
  assert.match(html, /window\.BOLD_PREVIEW = \{"pr":201,"db":"pr-201","functions":\["x"\]\}/);
  assert.ok(html.indexOf('functions-compat.js') < html.indexOf('js/preview.js') && html.indexOf('js/preview.js') < html.indexOf('js/bold.js'));
});

test('the pages: each preview’s folder is put up, changed and removed alone, in one commit, and the live site’s own pages win', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-')), sh = (bin, args, cwd) => execFileSync(bin, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  sh('git', ['init', '-q', '--bare', 'o'], d); sh('git', ['init', '-q', 'w'], d);
  const w = path.join(d, 'w'), run = (f, ...a) => sh('bash', [path.join(root, 'scripts/preview', f), ...a], w);
  sh('git', ['remote', 'add', 'origin', path.join(d, 'o')], w);
  const site = (name, files) => { const x = path.join(d, name); for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(x, f)), { recursive: true }); fs.writeFileSync(path.join(x, f), t); } return x; };
  const there = () => sh('git', ['ls-tree', '-r', '--name-only', 'previews'], path.join(d, 'o')).trim().split('\n').filter(Boolean);
  run('publish.sh', 'drop', '1');
  const a = site('a', { 'index.html': 'a', 'assets/x.js': 'x', 'old.html': 'o', '.gitignore': '*.html' });
  fs.symlinkSync('/etc/hosts', path.join(a, 'link.html'));
  run('publish.sh', 'put', '1', a); run('publish.sh', 'put', '2', site('b', { 'index.html': 'b' }));
  assert.deepStrictEqual(there(), ['pr-1/.gitignore', 'pr-1/assets/x.js', 'pr-1/index.html', 'pr-1/old.html', 'pr-2/index.html']);
  run('publish.sh', 'put', '1', site('a2', { 'index.html': 'new' }));
  assert.deepStrictEqual(there(), ['pr-1/index.html', 'pr-2/index.html']);
  assert.strictEqual(sh('git', ['rev-list', '--count', 'previews'], path.join(d, 'o')).trim(), '1');
  assert.strictEqual(sh('git', ['status', '--porcelain'], w), '');
  const live = site('live', { 'index.html': 'live', 'pr-2/index.html': 'mine' });
  run('gather.sh', live);
  const read = (f) => fs.readFileSync(path.join(live, f), 'utf8');
  assert.deepStrictEqual([read('index.html'), read('pr-1/index.html'), read('pr-2/index.html')], ['live', 'new', 'mine']);
  run('publish.sh', 'drop', '1'); assert.deepStrictEqual(there(), ['pr-2/index.html']);
  run('publish.sh', 'drop', '2'); run('gather.sh', site('live2', { 'index.html': '' }));
  for (const bad of ['0', '../x', '1 2', '']) assert.throws(() => run('publish.sh', 'put', bad, a));
});
