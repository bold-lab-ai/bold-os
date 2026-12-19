const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const access = require('../functions/access.js');
const gpuFn = require('../functions/gpu-servers.js');

function loadModel(){
  const src = fs.readFileSync(path.join(__dirname, '..', 'functions', 'gpu-model.js'), 'utf8');
  const ctx = { window: {} };
  vm.runInNewContext(src, ctx);
  return ctx.window.BoldGpuServers;
}

const M = loadModel();
const plain = (v) => JSON.parse(JSON.stringify(v));

// Minimal in-memory Firestore fake for testing functions/gpu-servers.js.
function makeFakeDb(){
  const store = new Map();
  const docApi = (col, id) => {
    const key = col + '/' + id;
    return {
      id,
      async get(){
        return { exists: store.has(key), id, data: () => store.has(key) ? structuredClone(store.get(key)) : undefined };
      },
      async set(val){ store.set(key, structuredClone(val)); },
      async update(patch){
        if (!store.has(key)) throw new Error('not-found');
        store.set(key, Object.assign(structuredClone(store.get(key)), structuredClone(patch)));
      },
    };
  };
  // Transactions run one at a time (as Firestore serializes conflicting ones); writes apply at commit.
  let chain = Promise.resolve();
  return {
    store,
    runTransaction(fn){
      const run = chain.then(async () => {
        const writes = [];
        const tx = { get: (ref) => ref.get(), update: (ref, patch) => { writes.push(() => ref.update(patch)); } };
        const out = await fn(tx);
        for (const w of writes) await w();
        return out;
      });
      chain = run.catch(() => {});
      return run;
    },
    collection(col){
      const docsOf = () => {
        const out = [];
        for (const [k, v] of store.entries()) {
          if (k.startsWith(col + '/')) {
            const id = k.slice(col.length + 1);
            out.push({ id, data: () => structuredClone(v) });
          }
        }
        return out;
      };
      return {
        doc: (id) => docApi(col, id),
        async get(){ const docs = docsOf(); return { docs, size: docs.length }; },
        where(field, op, val){
          return {
            async get(){
              const docs = docsOf().filter((d) => op === '==' && d.data()[field] === val);
              return { docs, size: docs.length };
            },
          };
        },
      };
    },
  };
}

function makeRes(){
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => { res.body = obj; return res; };
  return res;
}

class FakeHttpsError extends Error {
  constructor(code, message){ super(message); this.code = code; }
}

const NOW = 1_770_000_000_000;
const mkGpu = (index, utilPct, memUsedMb, memTotalMb = 81920, tempC = 50, processes = 0) => ({
  index, name: 'NVIDIA H100 80GB', utilPct, memUsedMb, memTotalMb, tempC, processes,
});

test('gpu-servers is a page of Who can do what, with no level set in code', () => {
  assert.ok(access.PAGES.some(([k, label]) => k === 'gpu-servers' && label === 'GPU servers'));
  // Until the BOLDiquette's table has its row, it is BOLD-internal like any page left out.
  assert.deepStrictEqual(access.DEFAULT_PAGES['gpu-servers'], { view: 'internal', edit: 'internal' });
  const parsed = access.parseAccessTable('| Page | Edit |\n|---|---|\n| Calendar | Everyone |\n| Your profile | Everyone |');
  assert.deepStrictEqual(parsed['gpu-servers'], { view: 'everyone', edit: 'internal' });
  // A page left out of the table takes no other page's starting level (Projects stays BOLD-internal).
  assert.deepStrictEqual(parsed.projects, { view: 'everyone', edit: 'internal' });
  const row = access.parseAccessTable('| Page | Edit |\n|---|---|\n| GPU servers | BOLD-exec |\n| Your profile | Everyone |');
  assert.deepStrictEqual(row['gpu-servers'], { view: 'everyone', edit: 'exec' });
});

test('validateServer validates fields and derives slug ID', () => {
  const ok = M.validateServer({
    name: 'BOLD H100 Node 01',
    gpuModel: 'NVIDIA H100 80GB',
    expectedGpus: 8,
    vramPerGpuGb: 80,
    location: 'UCL Cluster',
    hostname: 'h100-01.bold.internal',
  });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.id, 'bold-h100-node-01');
  assert.strictEqual(ok.data.staleMinutes, 10);
  assert.strictEqual(ok.data.overloadPct, 90);

  assert.strictEqual(M.validateServer({ name: '', gpuModel: 'H100', expectedGpus: 8 }).ok, false);
  // The cluster it's in, by its id, or none.
  assert.strictEqual(M.validateServer({ name: 'Node', gpuModel: 'H100', expectedGpus: 8, cluster: 'flair' }).data.cluster, 'flair');
  assert.strictEqual(M.validateServer({ name: 'Node', gpuModel: 'H100', expectedGpus: 8 }).data.cluster, '');
  assert.strictEqual(M.validateServer({ name: 'Node', gpuModel: 'H100', expectedGpus: 8, cluster: 'Not one' }).ok, false);
  // Optional tier and shared /home group.
  const tiered = M.validateServer({ name: 'Node', gpuModel: 'A40', expectedGpus: 8, tier: 'a40', sharedHomeGroup: 'shared-home' });
  assert.strictEqual(tiered.ok, true);
  assert.strictEqual(tiered.data.tier, 'a40');
  assert.strictEqual(tiered.data.sharedHomeGroup, 'shared-home');
  assert.strictEqual(M.validateServer({ name: 'Node', gpuModel: 'A40', expectedGpus: 8, tier: 'x'.repeat(41) }).ok, false);
  assert.strictEqual(M.validateServer({ name: 'Node', gpuModel: 'A40', expectedGpus: 8, sharedHomeGroup: 'bad group!' }).ok, false);
  assert.strictEqual(M.validateServer({ name: 'Node', id: 'BAD ID!', gpuModel: 'H100', expectedGpus: 8 }).ok, false);
  assert.strictEqual(M.validateServer({ name: 'Node', gpuModel: 'H100', expectedGpus: 0 }).ok, false);
  assert.strictEqual(M.validateServer({ name: 'Node', gpuModel: 'H100', expectedGpus: 8, overloadPct: 20 }).ok, false);
});

test('evaluateServer classifies healthy, overloaded, offline, fault, awaiting, and maintenance states', () => {
  const healthy = M.evaluateServer({
    id: 'h1', name: 'H1', gpuModel: 'H100', expectedGpus: 4,
    telemetry: {
      reportedAt: NOW - 30_000, source: 'agent', agentStatus: 'ok',
      gpus: [mkGpu(0, 80, 60000, 81920, 65, 1), mkGpu(1, 0, 512, 81920, 32, 0), mkGpu(2, 0, 512, 81920, 31, 0), mkGpu(3, 5, 1024, 81920, 33, 0)],
    },
  }, NOW);
  assert.strictEqual(healthy.status, 'healthy');
  assert.strictEqual(healthy.gpusFree, 3);
  assert.strictEqual(healthy.gpusBusy, 1);
  assert.strictEqual(healthy.isIssue, false);

  const overloaded = M.evaluateServer({
    id: 'h2', name: 'H2', gpuModel: 'H100', expectedGpus: 2, overloadPct: 90,
    telemetry: {
      reportedAt: NOW - 20_000, source: 'agent', agentStatus: 'ok',
      gpus: [mkGpu(0, 95, 76000, 81920, 74, 2), mkGpu(1, 92, 75000, 81920, 76, 1)],
    },
  }, NOW);
  assert.strictEqual(overloaded.status, 'overloaded');
  assert.strictEqual(overloaded.gpusFree, 0);
  assert.strictEqual(overloaded.isIssue, true);

  const thermalOverload = M.evaluateServer({
    id: 'h2b', name: 'H2b', gpuModel: 'H100', expectedGpus: 1,
    telemetry: {
      reportedAt: NOW - 20_000, source: 'agent', agentStatus: 'ok',
      gpus: [mkGpu(0, 50, 20000, 81920, 89, 1)],
    },
  }, NOW);
  assert.strictEqual(thermalOverload.status, 'overloaded');
  assert.match(thermalOverload.reasons.join(' '), /89°C/);

  const staleOffline = M.evaluateServer({
    id: 'h3', name: 'H3', gpuModel: 'A100', expectedGpus: 4, staleMinutes: 10,
    telemetry: {
      reportedAt: NOW - 25 * 60_000, source: 'agent', agentStatus: 'ok',
      gpus: [mkGpu(0, 0, 0), mkGpu(1, 0, 0), mkGpu(2, 0, 0), mkGpu(3, 0, 0)],
    },
  }, NOW);
  assert.strictEqual(staleOffline.status, 'offline');
  assert.strictEqual(staleOffline.online, false);
  assert.strictEqual(staleOffline.gpusFree, 0);
  assert.strictEqual(staleOffline.isIssue, true);

  const agentError = M.evaluateServer({
    id: 'h3b', name: 'H3b', gpuModel: 'A100', expectedGpus: 4,
    telemetry: { reportedAt: NOW - 10_000, source: 'agent', agentStatus: 'error', error: 'nvidia-smi failed', gpus: [] },
  }, NOW);
  assert.strictEqual(agentError.status, 'offline');
  assert.match(agentError.reasons[0], /nvidia-smi failed/);

  const gpuFault = M.evaluateServer({
    id: 'h4', name: 'H4', gpuModel: 'L40S', expectedGpus: 4,
    telemetry: { reportedAt: NOW - 15_000, source: 'agent', agentStatus: 'ok', gpus: [mkGpu(0, 0, 0), mkGpu(1, 0, 0), mkGpu(2, 0, 0)] },
  }, NOW);
  assert.strictEqual(gpuFault.status, 'fault');
  assert.strictEqual(gpuFault.isIssue, true);
  assert.match(gpuFault.reasons[0], /3 of 4 GPUs/);

  const awaiting = M.evaluateServer({ id: 'h5', name: 'H5', gpuModel: 'H100', expectedGpus: 8 }, NOW);
  assert.strictEqual(awaiting.status, 'awaiting');
  assert.strictEqual(awaiting.isIssue, true);

  const maint = M.evaluateServer({ id: 'h6', name: 'H6', gpuModel: 'H100', expectedGpus: 8, maintenance: true, maintenanceNote: 'Driver upgrade' }, NOW);
  assert.strictEqual(maint.status, 'maintenance');
  assert.strictEqual(maint.isIssue, false);
  assert.strictEqual(maint.gpusFree, 0);
});

test('summarizeFleet and filterServers aggregate capacity accurately and sort issues first', () => {
  const evaluated = [
    M.evaluateServer({ id: 'ok', name: 'Healthy', gpuModel: 'H100', expectedGpus: 4, telemetry: { reportedAt: NOW - 10_000, source: 'agent', agentStatus: 'ok', gpus: [mkGpu(0, 0, 0), mkGpu(1, 0, 0), mkGpu(2, 80, 60000, 81920, 60, 1), mkGpu(3, 0, 0)] } }, NOW),
    M.evaluateServer({ id: 'hot', name: 'Overloaded', gpuModel: 'H100', expectedGpus: 2, telemetry: { reportedAt: NOW - 10_000, source: 'agent', agentStatus: 'ok', gpus: [mkGpu(0, 96, 78000, 81920, 75, 2), mkGpu(1, 95, 78000, 81920, 75, 2)] } }, NOW),
    M.evaluateServer({ id: 'down', name: 'Offline', gpuModel: 'A100', expectedGpus: 4, telemetry: { reportedAt: NOW - 30 * 60_000, source: 'agent', agentStatus: 'ok', gpus: [mkGpu(0, 0, 0), mkGpu(1, 0, 0), mkGpu(2, 0, 0), mkGpu(3, 0, 0)] } }, NOW),
  ];
  const fleet = plain(M.summarizeFleet(evaluated));
  assert.strictEqual(fleet.serversTotal, 3);
  assert.strictEqual(fleet.serversOnline, 2);
  assert.strictEqual(fleet.serversOffline, 1);
  assert.strictEqual(fleet.serversOverloaded, 1);
  assert.strictEqual(fleet.issuesCount, 2);
  assert.strictEqual(fleet.gpusTotal, 10);
  assert.strictEqual(fleet.gpusFree, 3); // Offline server's 4 GPUs do NOT count as free!

  const sorted = plain(M.sortServers(evaluated).map((e) => e.id));
  assert.deepStrictEqual(sorted, ['down', 'hot', 'ok']);
  assert.deepStrictEqual(plain(M.filterServers(evaluated, { tab: 'issues' }).map((e) => e.id)), ['down', 'hot']);
  assert.deepStrictEqual(plain(M.filterServers(evaluated, { tab: 'available' }).map((e) => e.id)), ['ok']);
  assert.deepStrictEqual(plain(M.filterServers(evaluated, { tab: 'all', model: 'A100' }).map((e) => e.id)), ['down']);
});

test('gpuServerToken enforces edit access and hashes tokens', async () => {
  const db = makeFakeDb();
  let allowEdit = false;
  const svc = gpuFn.createGpuServers({
    db,
    HttpsError: FakeHttpsError,
    access: {
      async requireAccess(){
        if (!allowEdit) throw new FakeHttpsError('permission-denied', 'BOLD-exec only');
      },
    },
    now: () => NOW,
  });

  await assert.rejects(() => svc.handleTokenAction('internal@example.com', { action: 'list' }), /BOLD-exec/);

  allowEdit = true;
  // A key scoped to a server needs that server added first.
  await assert.rejects(() => svc.handleTokenAction('pi@example.com', { action: 'create', label: 'Node 01', serverId: 'bold-h100-01' }), /add it first/);
  await db.collection('gpuServers').doc('bold-h100-01').set({ name: 'BOLD H100 Node 01', gpuModel: 'NVIDIA H100 80GB', expectedGpus: 8 });
  const created = await svc.handleTokenAction('pi@example.com', { action: 'create', label: 'Node 01', serverId: 'bold-h100-01' });
  assert.ok(created.token.startsWith('bold_gpu_'));
  assert.strictEqual(created.id, gpuFn.sha256(created.token));

  // Stored doc never holds the raw token.
  const stored = db.store.get('gpuTokens/' + created.id);
  assert.strictEqual(stored.token, undefined);
  assert.strictEqual(stored.serverId, 'bold-h100-01');

  const listed = await svc.handleTokenAction('pi@example.com', { action: 'list' });
  assert.strictEqual(listed.tokens.length, 1);
  assert.strictEqual(listed.tokens[0].token, undefined);
  assert.strictEqual(listed.tokens[0].revoked, false);

  await svc.handleTokenAction('pi@example.com', { action: 'revoke', id: created.id });
  assert.strictEqual(db.store.get('gpuTokens/' + created.id).revoked, true);
});

test('gpuHeartbeat validates auth, scope, payload, rate limit, and preserves admin metadata', async () => {
  const db = makeFakeDb();
  let clock = NOW;
  const svc = gpuFn.createGpuServers({
    db,
    HttpsError: FakeHttpsError,
    access: { async requireAccess(){} },
    now: () => clock,
  });

  // Seed admin-configured server metadata.
  await db.collection('gpuServers').doc('bold-h100-01').set({
    name: 'BOLD H100 Node 01',
    location: 'UCL Cluster',
    gpuModel: 'NVIDIA H100 80GB',
    expectedGpus: 8,
    staleMinutes: 15,
    overloadPct: 88,
    maintenance: false,
    notes: 'Keep this note!',
  });

  const scoped = await svc.handleTokenAction('pi@example.com', { action: 'create', label: 'Scoped', serverId: 'bold-h100-01' });
  const cluster = await svc.handleTokenAction('pi@example.com', { action: 'create', label: 'Cluster', serverId: '' });

  // Non-GET/POST rejected
  let res = makeRes();
  await svc.handleHeartbeat({ method: 'PUT', headers: {} }, res);
  assert.strictEqual(res.statusCode, 405);

  // Unauthenticated GET rejected
  res = makeRes();
  await svc.handleHeartbeat({ method: 'GET', headers: {} }, res);
  assert.strictEqual(res.statusCode, 401);

  // Missing token rejected
  res = makeRes();
  await svc.handleHeartbeat({ method: 'POST', headers: {}, body: {} }, res);
  assert.strictEqual(res.statusCode, 401);

  // Wrong serverId for scoped token -> 403
  res = makeRes();
  await svc.handleHeartbeat({
    method: 'POST',
    headers: { authorization: 'Bearer ' + scoped.token },
    body: { serverId: 'bold-h100-02', gpus: [] },
  }, res);
  assert.strictEqual(res.statusCode, 403);

  // Valid heartbeat merges telemetry without overwriting admin metadata and clamps bad numbers
  res = makeRes();
  await svc.handleHeartbeat({
    method: 'POST',
    headers: { authorization: 'Bearer ' + scoped.token },
    body: {
      serverId: 'bold-h100-01',
      hostname: 'h100-01.ucl.ac.uk',
      gpus: [{ index: 0, name: 'NVIDIA H100 80GB', utilPct: 140, memUsedMb: 90000, memTotalMb: 81920, tempC: 68, processes: 2 }],
      host: { cpuLoad1: 10.2, cpuCores: 128, memUsedGb: 200, memTotalGb: 1024, diskUsedPct: 45 },
    },
  }, res);
  assert.strictEqual(res.statusCode, 200);
  const updated = db.store.get('gpuServers/bold-h100-01');
  assert.strictEqual(updated.name, 'BOLD H100 Node 01');
  assert.strictEqual(updated.notes, 'Keep this note!');
  assert.strictEqual(updated.expectedGpus, 8);
  assert.strictEqual(updated.telemetry.gpus[0].utilPct, 100);
  assert.strictEqual(updated.telemetry.gpus[0].memUsedMb, 81920);
  assert.strictEqual(updated.telemetry.reportedAt, NOW);

  // A server not added on the page is refused (404), and nothing is written for it.
  res = makeRes();
  await svc.handleHeartbeat({
    method: 'POST',
    headers: { authorization: 'Bearer ' + cluster.token },
    body: {
      serverId: 'new-a100-node',
      hostname: 'a100.local',
      gpus: [{ index: 0, name: 'NVIDIA A100 80GB', utilPct: 10, memUsedMb: 1024, memTotalMb: 81920, tempC: 40, processes: 0 }],
    },
  }, res);
  assert.strictEqual(res.statusCode, 404);
  assert.match(res.body.error, /add it on the GPU servers page/);
  assert.strictEqual(db.store.has('gpuServers/new-a100-node'), false);

  // Rate limit kicks in past 12/min for a per-server key
  for (let i = 0; i < 11; i++) {
    res = makeRes();
    await svc.handleHeartbeat({ method: 'POST', headers: { authorization: 'Bearer ' + scoped.token }, body: { serverId: 'bold-h100-01', gpus: [] } }, res);
    assert.strictEqual(res.statusCode, 200);
  }
  res = makeRes();
  await svc.handleHeartbeat({ method: 'POST', headers: { authorization: 'Bearer ' + scoped.token }, body: { serverId: 'bold-h100-01', gpus: [] } }, res);
  assert.strictEqual(res.statusCode, 429);

  // Revoked token rejected immediately
  clock += 65_000;
  await svc.handleTokenAction('pi@example.com', { action: 'revoke', id: scoped.id });
  res = makeRes();
  await svc.handleHeartbeat({ method: 'POST', headers: { authorization: 'Bearer ' + scoped.token }, body: { serverId: 'bold-h100-01', gpus: [] } }, res);
  assert.strictEqual(res.statusCode, 401);
});

test('gpuHeartbeat rate limit holds under parallel heartbeats', async () => {
  const db = makeFakeDb();
  const svc = gpuFn.createGpuServers({ db, HttpsError: FakeHttpsError, access: { async requireAccess(){} }, now: () => NOW });
  await db.collection('gpuServers').doc('bold-h100-01').set({ name: 'BOLD H100 Node 01', gpuModel: 'NVIDIA H100 80GB', expectedGpus: 1 });
  const key = await svc.handleTokenAction('pi@example.com', { action: 'create', label: 'Scoped', serverId: 'bold-h100-01' });
  const results = await Promise.all(Array.from({ length: 30 }, async () => {
    const res = makeRes();
    await svc.handleHeartbeat({ method: 'POST', headers: { authorization: 'Bearer ' + key.token }, body: { serverId: 'bold-h100-01', gpus: [] } }, res);
    return res.statusCode;
  }));
  assert.strictEqual(results.filter((c) => c === 200).length, 12);
  assert.strictEqual(results.filter((c) => c === 429).length, 18);
  assert.strictEqual(db.store.get('gpuTokens/' + key.id).count, 12);
});

test('aggregateJobs groups multi-GPU containers, keeps bare processes distinct, and filters cleanly', () => {
  const mkJobGpu = (index, jobs) => ({
    index, name: 'NVIDIA A40', utilPct: jobs.length ? 75 : 0, memUsedMb: jobs.length ? 20000 : 256,
    memTotalMb: 49152, tempC: 60, processes: jobs.length, jobs,
  });
  const s1 = M.evaluateServer({
    id: 'node-01', name: 'Node 01', hostname: 'node-01.internal', cluster: 'demo', tier: 'a40',
    gpuModel: 'NVIDIA A40', expectedGpus: 4,
    telemetry: {
      reportedAt: NOW - 10_000, source: 'agent', agentStatus: 'ok',
      gpus: [
        mkJobGpu(0, [{ pid: 100, user: 'alice', container: 'alice_train', uptime: 'About 2 hours ago', memMb: 18000 }]),
        mkJobGpu(1, [{ pid: 101, user: 'alice', container: 'alice_train', uptime: 'About 2 hours ago', memMb: 18000 }]),
        mkJobGpu(2, [{ pid: 200, user: 'bob', container: '', uptime: '', memMb: 12000 }]),
        mkJobGpu(3, []),
      ],
    },
  }, NOW);
  const jobs = plain(M.aggregateJobs([s1]));
  assert.strictEqual(jobs.length, 2);
  assert.strictEqual(jobs[0].container, 'alice_train');
  assert.strictEqual(jobs[0].gpusLabel, '0–1');
  assert.strictEqual(jobs[0].totalMemMb, 36000);
  assert.strictEqual(jobs[0].uptime, '~2 hours');
  assert.strictEqual(jobs[1].isBare, true);
  assert.strictEqual(jobs[1].user, 'bob');
  assert.strictEqual(jobs[1].gpusLabel, '2');

  assert.strictEqual(M.aggregateJobs([s1], { user: 'alice' }).length, 1);
  assert.strictEqual(M.filterServers([s1], { query: 'alice_train' }).length, 1);
  assert.strictEqual(M.filterServers([s1], { tier: 'a40', cluster: 'demo' }).length, 1);
  assert.strictEqual(M.filterServers([s1], { tier: 'h100' }).length, 0);
});

test('findFreeGpus prefers smaller adequate GPUs first and collapses shared /home sync targets', () => {
  const mkNode = (id, name, tier, vramMb, freeCount, totalCount, group) => M.evaluateServer({
    id, name, hostname: id + '.internal', cluster: 'lab', tier, sharedHomeGroup: group || '',
    gpuModel: 'GPU-' + Math.round(vramMb / 1024) + 'G', expectedGpus: totalCount,
    telemetry: {
      reportedAt: NOW - 10_000, source: 'agent', agentStatus: 'ok',
      gpus: Array.from({ length: totalCount }, (_, i) => ({
        index: i, name: 'GPU', utilPct: i < freeCount ? 0 : 80,
        memUsedMb: i < freeCount ? 256 : Math.round(vramMb * 0.7), memTotalMb: vramMb,
        tempC: 40, processes: i < freeCount ? 0 : 1,
      })),
    },
  }, NOW);

  const fleet = [
    mkNode('big-1', 'Big 1', 'a100', 81920, 4, 8, 'shared-nfs'),
    mkNode('mid-1', 'Mid 1', 'a40', 49152, 2, 8, 'shared-nfs'),
    mkNode('mid-2', 'Mid 2', 'l40s', 49152, 6, 8, ''),
    mkNode('small-1', 'Small 1', 'works', 12288, 2, 4, ''),
  ];

  // Need 2 GPUs with no VRAM minimum -> prefers cheapest adequate tier (works 12 GB) first.
  const any2 = plain(M.findFreeGpus(fleet, { cluster: 'lab', need: 2, limit: 4 }));
  assert.strictEqual(any2.satisfied, true);
  assert.deepStrictEqual(any2.candidates.map((c) => c.serverId), ['small-1', 'mid-2', 'mid-1', 'big-1']);
  assert.strictEqual(any2.candidates[0].deviceArg, '0,1');
  // shared-nfs (mid-1 + big-1) collapses to one representative host in syncTargets.
  assert.strictEqual(any2.syncTargets.groups.length, 1);
  assert.strictEqual(any2.syncTargets.groups[0].group, 'shared-nfs');
  assert.strictEqual(any2.syncTargets.hosts.length, 3);

  // Need 2 GPUs with >= 40 GB VRAM -> skips small-1 (12 GB), picks mid-2 (6 free) before mid-1 (2 free).
  const vram40 = plain(M.findFreeGpus(fleet, { cluster: 'lab', need: 2, minVramGb: 40, limit: 2 }));
  assert.deepStrictEqual(vram40.candidates.map((c) => c.serverId), ['mid-2', 'mid-1']);

  // Need 3 GPUs on tier a40 -> not satisfied (mid-1 only has 2 free).
  const none = plain(M.findFreeGpus(fleet, { cluster: 'lab', tier: 'a40', need: 3 }));
  assert.strictEqual(none.satisfied, false);
  assert.strictEqual(none.candidates.length, 0);
});

test('gpuHeartbeat supports per-GPU jobs, hostname matching, and authenticated GET discovery', async () => {
  const db = makeFakeDb();
  const svc = gpuFn.createGpuServers({
    db,
    HttpsError: FakeHttpsError,
    access: { async requireAccess(){} },
    now: () => NOW,
  });

  await db.collection('gpuServers').doc('node-01').set({
    name: 'Node 01', hostname: 'node-01.example.org', cluster: 'alpha', tier: 'a40', sharedHomeGroup: 'nfs',
    gpuModel: 'NVIDIA A40', expectedGpus: 8,
  });
  await db.collection('gpuServers').doc('node-02').set({
    name: 'Node 02', hostname: 'node-02.example.org', cluster: 'beta', tier: 'h100',
    gpuModel: 'NVIDIA H100', expectedGpus: 8,
  });

  const clusterKey = await svc.handleTokenAction('pi@example.com', { action: 'create', label: 'Fleet', serverId: '' });
  const scopedKey = await svc.handleTokenAction('pi@example.com', { action: 'create', label: 'One', serverId: 'node-01' });

  // GET discovery with cluster filter returns only that cluster's servers.
  let res = makeRes();
  await svc.handleHeartbeat({ method: 'GET', headers: { authorization: 'Bearer ' + clusterKey.token }, query: { cluster: 'alpha' } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.servers.length, 1);
  assert.strictEqual(res.body.servers[0].id, 'node-01');
  assert.strictEqual(res.body.servers[0].hostname, 'node-01.example.org');

  // Scoped key GET returns only its own server.
  res = makeRes();
  await svc.handleHeartbeat({ method: 'GET', headers: { authorization: 'Bearer ' + scopedKey.token }, query: {} }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.deepStrictEqual(res.body.servers.map((s) => s.id), ['node-01']);

  // POST matched by hostname (without matching serverId) records sanitized per-GPU jobs.
  res = makeRes();
  await svc.handleHeartbeat({
    method: 'POST',
    headers: { authorization: 'Bearer ' + clusterKey.token },
    body: {
      hostname: 'node-01.example.org',
      gpus: [{
        index: 0, name: 'NVIDIA A40', utilPct: 70, memUsedMb: 24000, memTotalMb: 49152, tempC: 62, processes: 0,
        jobs: [{ pid: 1234, user: 'alice', container: 'alice_run', uptime: 'About 1 hour ago', memMb: 24000 }],
      }],
    },
  }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.serverId, 'node-01');
  const saved = db.store.get('gpuServers/node-01');
  assert.strictEqual(saved.telemetry.gpus[0].processes, 1);
  assert.strictEqual(saved.telemetry.gpus[0].jobs.length, 1);
  assert.strictEqual(saved.telemetry.gpus[0].jobs[0].user, 'alice');
  assert.strictEqual(saved.telemetry.gpus[0].jobs[0].container, 'alice_run');
});
