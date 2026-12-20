// Scalable server search index (functions/search-index.js):
// tests inverted-index construction, O(K) prefix/term querying, composite-index fallback,
// incremental real-time updates, hash-diffed rebuilds, typo tolerance, pagination,
// zero email leakage, and strict per-user access/visibility enforcement.
const test = require('node:test');
const assert = require('node:assert');
const searchIndexLib = require('../functions/search-index');

// Minimal in-memory Firestore fake supporting collection, collectionGroup, doc, where (==, array-contains),
// orderBy, limit, select, batch, and optional simulated FAILED_PRECONDITION for composite indexes.
function makeFakeDb(initial = {}, opts = {}) {
  const store = new Map(); // fullPath -> data clone
  Object.keys(initial).forEach((p) => store.set(p, structuredClone(initial[p])));
  const metrics = { queries: 0, reads: 0, writes: 0, deletes: 0 };

  function docSnap(fullPath) {
    const exists = store.has(fullPath);
    const segs = fullPath.split('/');
    const id = segs[segs.length - 1];
    return {
      id, exists,
      ref: makeDocRef(fullPath),
      data: () => (exists ? structuredClone(store.get(fullPath)) : undefined),
    };
  }

  function makeDocRef(fullPath) {
    const segs = fullPath.split('/');
    const colPath = segs.slice(0, -1).join('/');
    return {
      id: segs[segs.length - 1],
      path: fullPath,
      parent: makeColRef(colPath),
      get: async () => { metrics.reads++; return docSnap(fullPath); },
      set: async (data, setOpts) => {
        metrics.writes++;
        const prev = setOpts && setOpts.merge && store.has(fullPath) ? store.get(fullPath) : {};
        store.set(fullPath, Object.assign({}, prev, structuredClone(data)));
      },
      delete: async () => { metrics.deletes++; store.delete(fullPath); },
      collection: (sub) => makeColRef(fullPath + '/' + sub),
    };
  }

  function makeQuery(basePathsFn, filters = [], order = null, lim = null) {
    return {
      where: (field, op, val) => makeQuery(basePathsFn, filters.concat([{ field, op, val }]), order, lim),
      orderBy: (field, dir = 'asc') => makeQuery(basePathsFn, filters, { field, dir }, lim),
      limit: (n) => makeQuery(basePathsFn, filters, order, n),
      select: () => makeQuery(basePathsFn, filters, order, lim),
      get: async () => {
        metrics.queries++;
        if (opts.failComposite && order && filters.length) {
          const err = new Error('The query requires an index.');
          err.code = 9;
          throw err;
        }
        let rows = basePathsFn().map((p) => docSnap(p));
        filters.forEach(({ field, op, val }) => {
          rows = rows.filter((snap) => {
            const v = snap.data()[field];
            if (op === '==') return v === val;
            if (op === 'array-contains') return Array.isArray(v) && v.includes(val);
            return false;
          });
        });
        if (order) {
          rows.sort((a, b) => {
            const av = a.data()[order.field] ?? 0, bv = b.data()[order.field] ?? 0;
            return order.dir === 'desc' ? (bv > av ? 1 : bv < av ? -1 : 0) : (av > bv ? 1 : av < bv ? -1 : 0);
          });
        }
        if (typeof lim === 'number') rows = rows.slice(0, lim);
        metrics.reads += rows.length;
        return { docs: rows };
      },
    };
  }

  function makeColRef(colPath) {
    const segs = colPath ? colPath.split('/') : [];
    const parentDocPath = segs.length > 1 ? segs.slice(0, -1).join('/') : null;
    const listDirect = () => Array.from(store.keys()).filter((p) => {
      if (!p.startsWith(colPath + '/')) return false;
      const rest = p.slice(colPath.length + 1);
      return rest.length > 0 && !rest.includes('/');
    });
    const q = makeQuery(listDirect);
    return Object.assign(q, {
      id: segs[segs.length - 1] || '',
      parent: parentDocPath ? makeDocRef(parentDocPath) : null,
      doc: (id) => makeDocRef(colPath + '/' + id),
    });
  }

  return {
    store, metrics,
    collection: (name) => makeColRef(name),
    collectionGroup: (name) => makeQuery(() => Array.from(store.keys()).filter((p) => {
      const segs = p.split('/');
      return segs.length >= 2 && segs[segs.length - 2] === name;
    })),
    doc: (p) => makeDocRef(p),
    batch: () => {
      const ops = [];
      return {
        set: (ref, data) => ops.push(() => ref.set(data)),
        delete: (ref) => ops.push(() => ref.delete()),
        commit: async () => { for (const fn of ops) await fn(); },
      };
    },
  };
}

function makeFixture(opts = {}) {
  const db = makeFakeDb({
    'handbook/boldiquette': {
      title: 'BOLDiquette', description: 'How the lab runs.',
      parts: [{ id: 'ml-cycle', title: 'ML Conference Cycle', section: 'Research', body: 'Submitting papers to ICML and NeurIPS.' }],
    },
    'guides/compute-guide': {
      title: 'Using GPU Clusters', description: 'Running reinforcement learning jobs on H100s.',
      parts: [{ id: 'slurm', title: 'Slurm basics', section: 'Jobs', body: 'Submit jobs with sbatch on the cluster.' }],
    },
    'skills/bench-skill': { title: 'Benchmark Runner', name: 'bench-runner', description: 'Run evaluation suites.', body: 'Automated harness.' },
    'events/open-symposium': { title: 'BOLD Symposium', place: 'Oxford', description: 'Annual gathering.', hidden: false, visibleTo: 'everyone' },
    'events/secret-retreat': { title: 'Exec Strategy Retreat', place: 'London', description: 'PIs only.', hidden: false, visibleTo: 'exec' },
    'events/unreleased-event': { title: 'Draft Secret Workshop', place: 'Oxford', description: 'Not out yet.', hidden: true, visibleTo: 'everyone' },
    'projects/proj-wm': { title: 'Sparse world models for control', owner: 'Pat PI', abstract: 'Planning in sparse latent spaces.', keywords: ['world-models', 'rl'] },
    'projectWorkspaces/proj-wm': { startedAt: 1000, completedAt: 0 },
    'problemBank/prob-1': { title: 'Long-horizon planning', objective: 'Solve sparse reward tasks.', archived: false },
    'problemBank/prob-archived': { title: 'Old archived problem', objective: 'Should not appear.', archived: true },
    'benchmarks/bm-1': { title: 'Planning v1', problem_id: 'prob-1', evaluator: { version: '1.0' }, task_kind: 'rl' },
    'benchmarks/bm-archived': { title: 'Archived Eval', problem_id: 'prob-archived', evaluator: { version: '0.1' } },
    'gpuServers/h100-01': { name: 'BOLD H100 Node 01', hostname: 'h100-01.bold', location: 'London', gpuModel: 'NVIDIA H100', expectedGpus: 8 },
    'members/alice@example.com': { email: 'alice@example.com', name: 'Alice Smith', role: 'PhD student', institution: 'Oxford', interests: 'World models and RL' },
    'people/UALICE': { email: 'alice@example.com', name: 'Alice Smith' },
    'partnerships/council': { name: 'Research Council', status: 'active', contributionType: 'funding', contribution: 'Core grant.' },
    'conversations/conv-open': { title: 'Open cluster discussion', body: 'Best Slurm flags.', name: 'Alice Smith', private: false },
    'conversations/conv-open/messages/m1': { body: 'Remember to request H100 memory.' },
    'conversations/conv-priv': { title: 'Private hiring thread', body: 'Confidential candidate notes.', name: 'Pat PI', private: true, readers: ['UPAT'] },
    'list_clusters/nscale': { title: 'Nscale H200 Cluster', description: 'Fast H200 training nodes.' },
  }, opts);

  const areaPolicy = opts.areaPolicy || {};
  const access = {
    requireAccess: async () => {},
    can: async (email, area) => {
      if (areaPolicy[area]) return areaPolicy[area](email);
      return true;
    },
    groupFor: async (email) => (email === 'pi@example.com' ? 'exec' : 'internal'),
    eventGroup: async (email) => (email === 'pi@example.com' ? 'exec' : 'internal'),
  };

  const svc = searchIndexLib({
    db,
    logger: { warn: () => {}, info: () => {}, error: () => {} },
    onCall: (_o, fn) => fn || _o,
    onSchedule: (_o, fn) => fn || _o,
    onDocumentWritten: (_o, fn) => fn || _o,
    HttpsError: class HttpsError extends Error { constructor(code, msg) { super(msg); this.code = code; } },
    signedInEmail: (req) => req.auth.token.email,
    isFullWrite: async (email) => email === 'pi@example.com',
    access,
    allProjectsFromCards: null,
    workspaceStarted: () => true,
  });

  return { db, svc };
}

test('cold-start bootstrap builds index once, stores zero emails, and hash-diffed rebuild skips unchanged docs', async () => {
  const { db, svc } = makeFixture();
  const res = await svc.queryIndex({ email: 'alice@example.com', slackId: 'UALICE' }, { mode: 'suggest', q: 'world' });
  assert.ok(res.suggestions.length >= 2);
  assert.strictEqual(res.suggestions[0].title, 'Sparse world models for control');

  // Verify zero emails anywhere in searchIndex docs!
  for (const [k, v] of db.store.entries()) {
    if (k.startsWith('searchIndex/')) {
      assert.ok(!k.includes('@'), 'doc id must never contain an email: ' + k);
      assert.ok(!JSON.stringify(v).includes('alice@example.com'), 'index entry must never contain email');
    }
  }

  // Second rebuild writes 0 changed documents!
  const summary = await svc.rebuildAll();
  assert.strictEqual(summary.written, 0);
  assert.ok(summary.count >= 14);
});

test('strict permission filtering hides private conversations, hidden events, exec-only events, restricted areas, and project bodies', async () => {
  const { svc } = makeFixture({
    areaPolicy: {
      partnerships: (e) => e === 'pi@example.com',
      projects: (e) => e === 'pi@example.com',
    },
  });

  // Private conversation: visible to UPAT, hidden from UALICE.
  const patPriv = await svc.queryIndex({ email: 'pi@example.com', slackId: 'UPAT' }, { mode: 'suggest', q: 'hiring' });
  const alicePriv = await svc.queryIndex({ email: 'alice@example.com', slackId: 'UALICE' }, { mode: 'suggest', q: 'hiring' });
  assert.strictEqual(patPriv.suggestions.length, 1);
  assert.strictEqual(alicePriv.suggestions.length, 0);
  assert.strictEqual(patPriv.suggestions[0].readers, undefined, 'readers list must never leak to client');

  // Exec-only event: visible to PI, hidden from internal. Unreleased hidden event: hidden from both!
  const patEv = await svc.queryIndex({ email: 'pi@example.com', slackId: 'UPAT' }, { mode: 'suggest', q: 'retreat' });
  const aliceEv = await svc.queryIndex({ email: 'alice@example.com', slackId: 'UALICE' }, { mode: 'suggest', q: 'retreat' });
  assert.strictEqual(patEv.suggestions.length, 1);
  assert.strictEqual(aliceEv.suggestions.length, 0);

  const unreleased = await svc.queryIndex({ email: 'pi@example.com', slackId: 'UPAT' }, { mode: 'suggest', q: 'draft secret' });
  assert.strictEqual(unreleased.suggestions.length, 0);

  // Restricted area (partnerships): visible to PI, hidden from Alice.
  const patPart = await svc.queryIndex({ email: 'pi@example.com', slackId: 'UPAT' }, { mode: 'suggest', q: 'council' });
  const alicePart = await svc.queryIndex({ email: 'alice@example.com', slackId: 'UALICE' }, { mode: 'suggest', q: 'council' });
  assert.strictEqual(patPart.suggestions.length, 1);
  assert.strictEqual(alicePart.suggestions.length, 0);

  // Below Projects' View: Alice can match project title, but gets empty snippet (no abstract leak!).
  const aliceProj = await svc.queryIndex({ email: 'alice@example.com', slackId: 'UALICE' }, { mode: 'suggest', q: 'sparse world' });
  assert.strictEqual(aliceProj.suggestions[0].title, 'Sparse world models for control');
  assert.strictEqual(aliceProj.suggestions[0].snippet, '');
});

test('typo tolerance, synonyms (rl), dynamic lists, and missing composite index fallback all work', async () => {
  const { svc } = makeFixture({ failComposite: true });
  const typo = await svc.queryIndex({ email: 'alice@example.com', slackId: 'UALICE' }, { mode: 'suggest', q: 'boldiquet' });
  assert.ok(typo.suggestions.some((s) => s.title === 'BOLDiquette'));

  const syn = await svc.queryIndex({ email: 'alice@example.com', slackId: 'UALICE' }, { mode: 'suggest', q: 'rl' });
  assert.ok(syn.suggestions.some((s) => s.title === 'Using GPU Clusters'), 'reinforcement learning must match "rl"');

  const cluster = await svc.queryIndex({ email: 'alice@example.com', slackId: 'UALICE' }, { mode: 'suggest', q: 'nscale' });
  assert.strictEqual(cluster.suggestions[0].scope, 'clusters');
});

test('incremental real-time triggers update, delete, archive benchmarks, and re-index conversation replies', async () => {
  const { db, svc } = makeFixture();
  await svc.rebuildAll();

  // Add a new skill incrementally.
  await svc.handleTopWrite('skills', 'new-skill', { title: 'Diffusion Trainer', description: 'Trains diffusion policies.' });
  const r1 = await svc.queryIndex({ email: 'alice@example.com', slackId: 'UALICE' }, { mode: 'suggest', q: 'diffus' });
  assert.strictEqual(r1.suggestions[0].title, 'Diffusion Trainer');

  // Delete that skill -> disappears immediately.
  await svc.handleTopWrite('skills', 'new-skill', null);
  const r2 = await svc.queryIndex({ email: 'alice@example.com', slackId: 'UALICE' }, { mode: 'suggest', q: 'diffus' });
  assert.strictEqual(r2.suggestions.length, 0);

  // Archive prob-1 -> removes both prob-1 and its benchmark bm-1!
  await svc.handleTopWrite('problemBank', 'prob-1', { title: 'Long-horizon planning', archived: true });
  const r3 = await svc.queryIndex({ email: 'alice@example.com', slackId: 'UALICE' }, { mode: 'suggest', q: 'planning' });
  assert.ok(!r3.suggestions.some((s) => s.scope === 'problems' || s.scope === 'benchmarks'), 'archived problem and its evaluator release must be removed');

  // Add a reply to conv-open -> searchable via nested trigger!
  db.store.set('conversations/conv-open/messages/m2', { body: 'Try using nccl_debug for multi-node training.' });
  await svc.handleNestedWrite('conversations', 'conv-open', 'messages', 'm2', { body: 'Try using nccl_debug for multi-node training.' });
  const r4 = await svc.queryIndex({ email: 'alice@example.com', slackId: 'UALICE' }, { mode: 'search', q: 'nccl_debug' });
  assert.strictEqual(r4.results.length, 1);
  assert.strictEqual(r4.results[0].title, 'Open cluster discussion');
});

test('siteSearch returns paginated results and per-scope counts across all scopes', async () => {
  const { svc } = makeFixture();
  const page1 = await svc.queryIndex({ email: 'alice@example.com', slackId: 'UALICE' }, { mode: 'search', q: 'h100', limit: 1, offset: 0 });
  assert.strictEqual(page1.results.length, 1);
  assert.ok(page1.total >= 2);
  assert.strictEqual(page1.hasMore, true);
  assert.ok(page1.counts['gpu-servers'] >= 1);

  const page2 = await svc.queryIndex({ email: 'alice@example.com', slackId: 'UALICE' }, { mode: 'search', q: 'h100', limit: 1, offset: 1 });
  assert.strictEqual(page2.results.length, 1);
  assert.notStrictEqual(page2.results[0].id, page1.results[0].id);
});

test('chunkOpsByIndexBudget stays strictly under Firestore batch and index-entry limits', () => {
  const ops = Array.from({ length: 120 }, (_, i) => ({
    type: 'set',
    data: { prefixes: Array.from({ length: 60 }, (_, j) => 'p' + j), terms: Array.from({ length: 120 }, (_, j) => 't' + j) },
    id: i,
  }));
  const chunks = searchIndexLib.chunkOpsByIndexBudget(ops);
  assert.ok(chunks.length >= 8, 'heavy docs must be split into small batches, got ' + chunks.length);
  for (const ch of chunks) {
    assert.ok(ch.length <= searchIndexLib.BATCH_MAX_OPS);
    const est = ch.reduce((s, o) => s + searchIndexLib.estimateIndexEntries(o), 0);
    assert.ok(est <= searchIndexLib.BATCH_MAX_INDEX_ENTRIES, 'batch est entries exceeded budget: ' + est);
  }
});

test('permission checker deduplicates parallel access.can calls per area (no read storm)', async () => {
  const docs = {};
  for (let i = 0; i < 30; i++) {
    docs['skills/skill-' + i] = { title: 'World skill ' + i, description: 'RL benchmark helper ' + i };
  }
  const db = makeFakeDb(docs);
  let canCalls = 0;
  const svc = searchIndexLib({
    db,
    logger: { warn: () => {}, info: () => {}, error: () => {} },
    onCall: (_o, fn) => fn || _o,
    onSchedule: (_o, fn) => fn || _o,
    onDocumentWritten: (_o, fn) => fn || _o,
    HttpsError: class HttpsError extends Error {},
    signedInEmail: (req) => req.auth.token.email,
    isFullWrite: async () => false,
    access: {
      requireAccess: async () => {},
      can: async () => { canCalls++; await new Promise((r) => setTimeout(r, 2)); return true; },
      groupFor: async () => 'internal',
    },
    allProjectsFromCards: null,
    workspaceStarted: () => true,
  });

  const res = await svc.queryIndex({ email: 'alice@example.com', slackId: 'UALICE' }, { mode: 'suggest', q: 'world' });
  assert.strictEqual(res.suggestions.length, 6);
  assert.strictEqual(canCalls, 1, '30 skills in the same area must trigger only 1 access.can call, got ' + canCalls);
});

test('getCatalog returns compact permission-filtered catalog, excludes private/hidden/comments, and supports etag', async () => {
  const { svc } = makeFixture({
    areaPolicy: { partnerships: (e) => e === 'pi@example.com' },
  });
  const aliceCat = await svc.getCatalog({ email: 'alice@example.com', slackId: 'UALICE' }, '');
  assert.ok(aliceCat.etag);
  assert.ok(aliceCat.items.some((x) => x.title === 'BOLDiquette'));
  assert.ok(aliceCat.items.some((x) => x.title === 'Sparse world models for control'));
  assert.ok(!aliceCat.items.some((x) => x.title === 'Private hiring thread'), 'private conversations excluded');
  assert.ok(!aliceCat.items.some((x) => x.title === 'Draft Secret Workshop'), 'hidden events excluded');
  assert.ok(!aliceCat.items.some((x) => x.title === 'Exec Strategy Retreat'), 'exec events excluded for internal');
  assert.ok(!aliceCat.items.some((x) => x.title === 'Research Council'), 'restricted area excluded');
  assert.ok(!aliceCat.items.some((x) => x.scope === 'comments'), 'comments excluded from catalog');

  // Calling back with same etag returns compact unchanged response.
  const again = await svc.getCatalog({ email: 'alice@example.com', slackId: 'UALICE' }, aliceCat.etag);
  assert.strictEqual(again.unchanged, true);
  assert.strictEqual(again.items, undefined);

  // PI sees exec event and restricted partnership.
  const piCat = await svc.getCatalog({ email: 'pi@example.com', slackId: 'UPAT' }, '');
  assert.ok(piCat.items.some((x) => x.title === 'Exec Strategy Retreat'));
  assert.ok(piCat.items.some((x) => x.title === 'Research Council'));
});
