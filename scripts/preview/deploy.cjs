'use strict';
// Makes, updates and removes a pull request's preview (docs/PREVIEWS.md). Runs in the job that has the
// credentials, always this file as it is on main. A pull request's files are only ever data here: copied,
// or handed to Google to build; never run.
const fs = require('node:fs'), path = require('node:path');
const { plan } = require('./plan.cjs'), { pack } = require('./pack.cjs');
const PROJECT = 'bold-d7ff2', REGION = 'europe-west2', SITE = 'https://bold-lab-ai.github.io/bold-os/';
const account = (name) => name + '@' + PROJECT + '.iam.gserviceaccount.com';
const ENV = (db) => ({ BOLD_PREVIEW: '1', BOLD_PREVIEW_DB: db, GCLOUD_PROJECT: PROJECT, FIREBASE_CONFIG: JSON.stringify({ projectId: PROJECT, storageBucket: PROJECT + '.firebasestorage.app' }) });
const dbName = (pr) => { if (!Number.isInteger(pr) || pr < 1 || pr > 999999) throw new Error('Not a pull request’s number: ' + pr); return 'pr-' + pr; };
const fnName = (pr, name) => 'pr' + pr + '-' + name.toLowerCase();

// Each command as [program, arguments…]: run without a shell.
const commands = {
  exists: (db) => ['gcloud', 'firestore', 'databases', 'describe', '--database=' + db, '--project=' + PROJECT, '--format=value(name)'],
  clone: (db, at) => ['gcloud', 'firestore', 'databases', 'clone', '--project=' + PROJECT, '--source-database=projects/' + PROJECT + '/databases/(default)', '--snapshot-time=' + at, '--destination-database=' + db, '--format=value(name)'],
  cloneDone: (op) => ['gcloud', 'firestore', 'operations', 'describe', op, '--format=value(done,error.message)'],
  // A copy is protected from deletion because the live database is. Only ever a preview's.
  unprotect: (db) => {
    if (!/^pr-[1-9]\d{0,5}$/.test(db)) throw new Error('Not a preview’s database: ' + db);
    return ['gcloud', 'firestore', 'databases', 'update', '--database=' + db, '--project=' + PROJECT, '--no-delete-protection', '--quiet', '--format=none'];
  },
  dropDb: (db) => ['gcloud', 'firestore', 'databases', 'delete', '--database=' + db, '--project=' + PROJECT, '--quiet'],
  rules: (config) => ['npx', '--yes', 'firebase-tools@15.34.2', 'deploy', '--non-interactive', '--project', PROJECT, '--config', config, '--only', 'firestore'],
  fn: (pr, f, dir, envFile) => ['gcloud', 'functions', 'deploy', fnName(pr, f.name), '--gen2', '--quiet', '--region=' + REGION, '--project=' + PROJECT, '--runtime=nodejs22',
    '--source=' + dir, '--entry-point=' + f.name, '--env-vars-file=' + envFile, '--max-instances=2', '--memory=' + f.memory + 'Mi', '--timeout=' + f.timeout + 's',
    '--service-account=' + account('preview-runtime'), '--build-service-account=projects/' + PROJECT + '/serviceAccounts/' + account('preview-build'),
    '--docker-repository=projects/' + PROJECT + '/locations/' + REGION + '/repositories/previews', '--format=value(state)'].concat(
    f.kind === 'callable' ? ['--trigger-http', '--allow-unauthenticated'] :
      ['--no-allow-unauthenticated', '--trigger-location=' + REGION, '--trigger-service-account=' + account('preview-runtime'), '--trigger-event-filters=type=' + f.event,
        '--trigger-event-filters=database=' + dbName(pr), '--trigger-event-filters=namespace=(default)', '--trigger-event-filters-path-pattern=document=' + f.document]),
  // A trigger's events reach it as preview-runtime, which may call it: on the function itself, as Cloud Run's names can't
  // be checked by a condition on the project (setup.sh).
  invoker: (pr, name) => ['gcloud', 'run', 'services', 'add-iam-policy-binding', fnName(pr, name), '--quiet', '--region=' + REGION, '--project=' + PROJECT,
    '--member=serviceAccount:' + account('preview-runtime'), '--role=roles/run.invoker', '--format=none'],
  listFns: (pr) => ['gcloud', 'functions', 'list', '--project=' + PROJECT, '--regions=' + REGION, '--filter=name~/functions/pr' + pr + '-', '--format=value(name.basename())'],
  dropFn: (name) => ['gcloud', 'functions', 'delete', name, '--gen2', '--quiet', '--region=' + REGION, '--project=' + PROJECT],
};

// The minute that just ended: what a copy can be made from.
const lastMinute = (now) => new Date(Math.floor(now / 60000) * 60000 - 60000).toISOString().replace('.000Z', 'Z');

async function database(db, { run, sleep, now, log }){
  if ((await run(commands.exists(db))).code === 0) return false;
  const made = await run(commands.clone(db, lastMinute(now())));
  const op = (/projects\/\S+\/operations\/\S+/.exec(made.out) || [])[0];
  if (made.code !== 0 || !op) throw new Error('The copy of the data couldn’t be started.\n' + made.err);
  log('Copying the data (about 11 minutes)…');
  for (let i = 0; i < 160; i++) {   // 40 minutes
    const r = await run(commands.cloneDone(op)), [done, error] = r.out.trim().split('\t');
    if (r.code === 0 && /true/i.test(done || '')) { if (error) throw new Error('The copy of the data failed: ' + error); return true; }
    await sleep(15000);
  }
  throw new Error('The copy of the data is taking over 40 minutes.');
}

// A pull request's preview, made or brought up to date. src: its files. → the plan.
async function open({ input, src, work }, io){
  const { run, log } = io, p = plan(input);
  if (p.problems.length || p.kind === 'pages') return p;
  await database(p.db, io);
  // Its rules and indexes, on its copy: our own firebase.json, its two files.
  const conf = path.join(work, 'rules');
  fs.mkdirSync(conf, { recursive: true });
  for (const f of ['firestore.rules', 'firestore.indexes.json']) {
    const from = path.join(src, 'firebase', f);
    if (!fs.lstatSync(from).isFile()) throw new Error(f + ' isn’t a plain file.');
    fs.copyFileSync(from, path.join(conf, f));
  }
  fs.writeFileSync(path.join(conf, 'firebase.json'), JSON.stringify({ firestore: [{ database: p.db, rules: 'firestore.rules', indexes: 'firestore.indexes.json' }] }));
  must(await run(commands.rules(path.join(conf, 'firebase.json'))), 'Its rules couldn’t be deployed.');
  if (p.functions.length) {
    const dir = pack('pr', { from: src, to: path.join(work, 'pack'), names: p.functions.map((f) => f.name) });
    const env = path.join(work, 'env.json');
    fs.writeFileSync(env, JSON.stringify(ENV(p.db)));
    for (const f of p.functions) {
      log('Deploying ' + f.name + '…');
      must(await run(commands.fn(p.pr, f, dir, env)), f.name + ' couldn’t be deployed.');
      if (f.kind !== 'callable') must(await run(commands.invoker(p.pr, f.name)), f.name + ' couldn’t be allowed to run.');
    }
  }
  // What an earlier push changed and this one doesn't.
  const keep = new Set(p.functions.map((f) => fnName(p.pr, f.name)));
  for (const name of await deployed(p.pr, io)) if (!keep.has(name)) must(await run(commands.dropFn(name)), name + ' couldn’t be removed.');
  return p;
}
async function deployed(pr, { run }){
  const r = must(await run(commands.listFns(pr)), 'The preview’s functions couldn’t be listed.');
  return r.out.split('\n').map((s) => s.trim()).filter((s) => new RegExp('^pr' + pr + '-[a-z0-9]+$').test(s));   // never any other
}
async function close(pr, io){
  const db = dbName(pr);
  for (const name of await deployed(pr, io)) must(await io.run(commands.dropFn(name)), name + ' couldn’t be removed.');
  if ((await io.run(commands.exists(db))).code !== 0) return;
  for (let i = 0; i < 10; i++) {   // "concurrent database changes", just after a copy's made
    let r = await io.run(commands.unprotect(db));
    if (r.code === 0) r = await io.run(commands.dropDb(db));
    if (r.code === 0) return;
    if (!/ABORTED|concurrent/i.test(r.err)) throw new Error('Its database couldn’t be removed.\n' + r.err);
    await io.sleep(20000);
  }
  throw new Error('Its database couldn’t be removed: it’s still changing.');
}
function must(r, what){ if (r.code !== 0) throw new Error(what + '\n' + r.err); return r; }

// The comment on the pull request (one, kept up to date).
const MARK = '<!-- bold-os-preview -->';
function comment(p, { failed } = {}){
  const at = SITE + 'pr-' + p.pr + '/', lines = [MARK];
  if (p.problems.length) lines.push('**No preview yet.**', '', ...p.problems.map((x) => '- ' + x), '', 'Fix the description, then push or edit it again.');
  else if (failed) lines.push('**The preview couldn’t be made.** See the “Preview: publish” run on the Actions tab.');
  else {
    lines.push('**[Open the preview](' + at + ')**', '', p.kind === 'pages' ? 'It uses the real data: what you do there is real.' : 'It has its own copy of the data: nothing there reaches BOLD.OS or anyone.');
    if (p.pages.length) lines.push('', 'Have a look at:', ...p.pages.map((x) => '- ' + at + x));
    if (p.notes.length) lines.push('', 'Not in this preview:', ...p.notes.map((x) => '- ' + x));
  }
  return lines.join('\n') + '\n';
}
module.exports = { open, close, comment, commands, lastMinute, MARK };

function io(){
  const { spawn } = require('node:child_process');
  return {
    run: ([bin, ...args]) => new Promise((resolve) => {
      const c = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '', err = '';
      c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
      c.on('error', (e) => resolve({ code: 1, out, err: String(e) })); c.on('close', (code) => resolve({ code, out, err }));
    }),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: Date.now, log: console.log,
  };
}
// node deploy.cjs open <in.json> <src> <work> <comment.md>  |  close <pr>
if (require.main === module) (async () => {
  const [, , what, a, src, work, out] = process.argv;
  if (what === 'close') return close(Number(a), io());
  if (what !== 'open') throw new Error('open or close');
  const input = JSON.parse(fs.readFileSync(a, 'utf8'));
  try {
    const p = await open({ input, src, work }, io());
    fs.writeFileSync(out, comment(p));
    if (p.problems.length) process.exitCode = 1;
  } catch (err) { fs.writeFileSync(out, comment(plan(input), { failed: true })); throw err; }
})().catch((e) => { console.error(e.message || e); process.exit(1); });
