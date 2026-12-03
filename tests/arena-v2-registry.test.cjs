const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {parseHTML} = require('linkedom');

const factory = require('../functions/benchmark-registry');
const catalogue = require('../functions/benchmark-catalogue');
const {harness} = require('./benchmark-registry.test.cjs');

function arenaV2Record(overrides = {}) {
  return {
    schema: 'bold.autokaggle.registration.v2',
    source_id: 'autokaggle:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    idempotency_key: 'a'.repeat(64),
    destinations: ['problem_bank'],
    session: { application: 'arena_v2' },
    title: 'Catalyst Thermal Stability Cohort',
    objective: 'Predict catalyst thermal stability across disjoint geographic regions.',
    task_kind: 'supervised_regression',
    evaluator: {
      verifier_id: '5c61a8aeee7a3a1e',
      version: 1,
      lock_sha256: '1'.repeat(64),
      contract_sha256: '2'.repeat(64),
      leaderboard_url: 'https://verifier.example.org/verifiers/5c61a8aeee7a3a1e',
      user_kit_url: 'https://verifier.example.org/v1/verifiers/5c61a8aeee7a3a1e/user-kit',
      verifier_code_url: 'https://verifier.example.org/v1/verifiers/5c61a8aeee7a3a1e/verifier.py',
      cohort_sha256: '3'.repeat(64),
      has_private_test: true,
      process_split: true,
    },
    validation: {
      build: 'passed',
      contract_coverage: 'passed',
      valid_fixture: 'passed',
      invalid_fixture: 'passed',
      constraint_fixture: 'passed',
      cohort_registered: 'validated',
    },
    details: {
      metrics: 'mae (minimize), rmse (minimize)',
      submission_format: 'load_model(weights_path, device) -> predict(rows)',
      data_assets: '6-region disjoint CSV cohort (train=20, val=5, private_test=5)',
    },
    ...overrides,
  };
}

test('v2 Open Intelligence Arena registration normalizes, validates stage, registers, approves, and lists in catalogue', async () => {
  const h = harness();
  const r = arenaV2Record();
  const norm = factory.normalize(r);
  assert.equal(norm.schema, 'bold.autokaggle.registration.v2');
  assert.equal(norm.stage, 'validated');
  assert.equal(norm.evaluator.verifier_id, '5c61a8aeee7a3a1e');

  // Without a registered real cohort, passing all 3 fixtures yields stage = checked.
  const checkedOnly = factory.normalize(arenaV2Record({
    validation: {
      build: 'passed',
      contract_coverage: 'passed',
      valid_fixture: 'passed',
      invalid_fixture: 'passed',
      constraint_fixture: 'passed',
      cohort_registered: 'not_run',
    },
  }));
  assert.equal(checkedOnly.stage, 'checked');

  // Unsafe URLs or bad verifier_id are rejected.
  assert.throws(() => factory.normalize(arenaV2Record({
    evaluator: { ...r.evaluator, leaderboard_url: 'javascript:alert(1)' },
  })));
  assert.throws(() => factory.normalize(arenaV2Record({
    evaluator: { ...r.evaluator, verifier_id: 'not-hex' },
  })));

  // Register v2 release in one transaction; retries return the same receipt.
  const first = await h.call({ action: 'register', registration: r });
  assert.match(first.benchmark_id, /^ak-[a-f0-9]{24}-5c61a8aeee7a3a1e$/);
  assert.equal(first.verifier_id, '5c61a8aeee7a3a1e');
  assert.deepEqual(await h.call({ action: 'register', registration: r }), first);

  // PI/admin approves the v2 release.
  const approved = await h.call({ action: 'approve', benchmark_id: first.benchmark_id, note: 'Cohort and lock verified.' }, 'admin@example.invalid');
  assert.deepEqual(approved, { ok: true });

  // Problem detail returns the v2 release with approval.
  const view = await h.call({ action: 'get', problem_id: first.problem_id });
  assert.equal(view.versions.length, 1);
  assert.equal(view.versions[0].schema, 'bold.autokaggle.registration.v2');
  assert.equal(view.versions[0].evaluator.verifier_id, '5c61a8aeee7a3a1e');
  assert.ok(view.versions[0].approval);

  // Catalogue cursor regex accepts v2 release IDs (16-hex verifier_id) and rejects malformed IDs.
  const benchmarkRow = {
    id: first.benchmark_id,
    data: () => ({
      problem_id: first.problem_id,
      title: r.title,
      stage: 'validated',
      evaluator: { version: 1 },
      createdAt: 1700000000000,
    }),
  };
  let lastStartAfter = null;
  const catDb = {
    collection(name) {
      if (name === 'benchmarks') {
        const query = {
          orderBy() { return query; },
          startAfter(at, id) { lastStartAfter = { at, id }; return query; },
          limit() { return query; },
          select() { return query; },
          async get() { return { size: 1, docs: [benchmarkRow] }; },
        };
        return query;
      }
      return { doc(id) { return { id }; } };
    },
    async getAll(...args) {
      const refs = args.filter(a => a && typeof a.id === 'string');
      return refs.map(ref => ({
        id: ref.id,
        exists: true,
        get(field) { return field === 'archived' ? false : r.title; },
      }));
    },
  };
  const listed = await catalogue.listBenchmarkReleases(catDb, { cursor: null }, (c, m) => new Error(`${c}:${m}`));
  assert.ok(listed.items.some(item => item.id === first.benchmark_id));
  await catalogue.listBenchmarkReleases(catDb, { cursor: { id: first.benchmark_id, at: 1700000000000 } }, (c, m) => new Error(`${c}:${m}`));
  assert.deepEqual(lastStartAfter, { at: 1700000000000, id: first.benchmark_id });
  await assert.rejects(
    () => catalogue.listBenchmarkReleases(catDb, { cursor: { id: first.problem_id + '-short', at: 1700000000000 } }, (c, m) => new Error(`${c}:${m}`)),
    /invalid-argument/
  );
});

test('problem.js renders v2 Open Intelligence Arena release links and launches /lite/v2/from-problem', async () => {
  const script = fs.readFileSync(require.resolve('../src/assets/js/pages/problem.js'), 'utf8');
  const id = 'ak-' + '4'.repeat(24);
  const { document } = parseHTML('<html><head></head><body><p id="detailMsg"></p><div id="problemBody"></div></body></html>');
  const visits = [];
  const location = { search: '?problem=' + id, hash: '#tab=releases', assign: url => visits.push(new URL(url)) };
  const release = {
    id: id + '-5c61a8aeee7a3a1e',
    schema: 'bold.autokaggle.registration.v2',
    source_id: 'autokaggle:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    title: 'Catalyst Thermal Stability Cohort',
    stage: 'validated',
    createdAt: Date.now(),
    evaluator: {
      verifier_id: '5c61a8aeee7a3a1e',
      version: 1,
      lock_sha256: '1'.repeat(64),
      contract_sha256: '2'.repeat(64),
      leaderboard_url: 'https://verifier.example.org/verifiers/5c61a8aeee7a3a1e',
      user_kit_url: 'https://verifier.example.org/v1/verifiers/5c61a8aeee7a3a1e/user-kit',
      verifier_code_url: 'https://verifier.example.org/v1/verifiers/5c61a8aeee7a3a1e/verifier.py',
      cohort_sha256: '3'.repeat(64),
      has_private_test: true,
      process_split: true,
    },
    validation: { build: 'passed', contract_coverage: 'passed', valid_fixture: 'passed', invalid_fixture: 'passed', constraint_fixture: 'passed', cohort_registered: 'validated' },
    details: { metrics: 'mae, rmse', submission_format: 'predict(rows)' },
    approval: null,
  };
  const callable = async data => {
    if (data.action === 'projects') return { data: { items: [] } };
    if (data.action === 'get') {
      return {
        data: {
          handoff_enabled: false,
          can_approve: true,
          problem: { id, title: 'Catalyst stability', objective: 'Predict stability', stage: 'validated', evaluator: release.evaluator, papers: [], projects: [] },
          versions: [release],
          history: [],
        },
      };
    }
    return { data: {} };
  };
  const urls = {
    autokaggleUrl: 'https://ak.example/',
    autokaggleLiteUrl: 'https://v2.example/lite/v2',
    arenaLeaderboardUrl: 'https://verifier.example.org',
  };
  const BOLD = { getAuth: () => true, escapeHtml: String, can: () => true, confirmAction: async () => true, onUser: cb => cb({ uid: 'u1' }), onAccess: () => {} };
  vm.runInNewContext(script, {
    BOLD,
    document,
    location,
    URL,
    URLSearchParams,
    firebase: { app: () => ({ functions: () => ({ httpsCallable: () => callable }) }) },
    BOLDRegistryLinks: { defaults: urls, serviceUrl: v => v, formatText: String, loadServiceUrls: async () => urls },
    BoldProblemPapers: { unavailableReason: () => '' },
  });
  await new Promise(resolve => setImmediate(resolve));

  const bodyHtml = document.getElementById('problemBody').innerHTML;
  assert.match(bodyHtml, /Open Leaderboard/);
  assert.match(bodyHtml, /https:\/\/verifier\.example\.org\/verifiers\/5c61a8aeee7a3a1e/);
  assert.match(bodyHtml, /Download Participant Kit/);
  assert.match(bodyHtml, /Open in Arena Studio/);
  assert.match(bodyHtml, /5c61a8aeee7a3a1e/);

  await document.getElementById('addVerifier').onclick();
  assert.equal(visits.length, 1);
  assert.equal(visits[0].origin + visits[0].pathname, 'https://v2.example/lite/v2/from-problem');
});
