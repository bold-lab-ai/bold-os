'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createWorkTracking, parseGithubRepo, projectReposOf } = require('../functions/work-tracking');

class FakeHttpsError extends Error {
  constructor(code, message){ super(message); this.code = code; }
}

function makeFakeDb(){
  const store = new Map();
  const keyOf = (col, id) => col + '/' + id;
  function makeDocRef(pathStr){
    return {
      id: pathStr.split('/').pop(),
      path: pathStr,
      async get(){
        const d = store.get(pathStr);
        return { exists: d !== undefined, id: pathStr.split('/').pop(), data: () => d };
      },
      async set(val){ store.set(pathStr, JSON.parse(JSON.stringify(val))); },
      async update(patch){
        const cur = store.get(pathStr) || {};
        store.set(pathStr, Object.assign({}, cur, JSON.parse(JSON.stringify(patch))));
      },
      collection(sub){ return makeColRef(pathStr + '/' + sub); }
    };
  }
  function makeColRef(prefix){
    const filters = [];
    const col = {
      doc(id){ return makeDocRef(prefix + '/' + id); },
      where(field, op, val){ filters.push({ field, op, val }); return col; },
      orderBy(){ return col; },
      limit(){ return col; },
      select(){ return col; },
      async get(){
        const docs = [];
        for (const [k, v] of store.entries()) {
          if (!k.startsWith(prefix + '/')) continue;
          const rest = k.slice(prefix.length + 1);
          if (rest.includes('/')) continue;
          let ok = true;
          for (const f of filters) {
            const cur = v[f.field];
            if (f.op === '==' && cur !== f.val) ok = false;
            if (f.op === 'array-contains' && (!Array.isArray(cur) || !cur.includes(f.val))) ok = false;
          }
          if (ok) docs.push({ id: rest, data: () => v });
        }
        return { docs, size: docs.length, empty: docs.length === 0 };
      }
    };
    return col;
  }
  return {
    store,
    collection: (name) => makeColRef(name),
    batch(){
      const ops = [];
      return {
        set(ref, val){ ops.push(() => ref.set(val)); },
        update(ref, val){ ops.push(() => ref.update(val)); },
        async commit(){ for (const fn of ops) await fn(); }
      };
    }
  };
}

test('parseGithubRepo and projectReposOf extract and deduplicate repos cleanly', () => {
  assert.deepEqual(parseGithubRepo('https://github.com/bold-lab-ai/proj-alpha.git'), { owner: 'bold-lab-ai', repo: 'proj-alpha', full: 'bold-lab-ai/proj-alpha' });
  assert.deepEqual(parseGithubRepo('proj-beta', 'bold-lab-ai'), { owner: 'bold-lab-ai', repo: 'proj-beta', full: 'bold-lab-ai/proj-beta' });
  const repos = projectReposOf({ repoName: 'proj-a', work: { repos: ['proj-a', 'bold-lab-ai/proj-b'] }, ownRepoUrl: 'https://github.com/ext/repo' }, 'bold-lab-ai');
  assert.equal(repos.length, 3);
});

test('workTelemetryToken + workTelemetryHeartbeat authenticate, ingest, and enforce revocation', async () => {
  const db = makeFakeDb();
  await db.collection('projectWorkspaces').doc('p1').set({ title: 'Alpha', repoName: 'proj-alpha', members: ['alice@bold.ai'] });
  const wt = createWorkTracking({
    db, HttpsError: FakeHttpsError, logger: { info(){}, warn(){}, error(){} },
    isFullWrite: async () => false, requireSeesProject: async () => true,
    githubApp: async () => [], GITHUB_ORG: 'bold-lab-ai',
    now: () => Date.UTC(2026, 11, 19, 12, 0, 0)
  });

  const created = await wt.handleTokenAction('alice@bold.ai', { action: 'create', label: 'MacBook' });
  assert.match(created.token, /^bold_work_[0-9a-f]{48}$/);

  const send = async (authHeader, body) => {
    let statusCode = 0, jsonBody = null;
    const res = {
      set(){},
      status(c){ statusCode = c; return this; },
      send(){},
      json(b){ jsonBody = b; }
    };
    await wt.handleHeartbeat({ method: 'POST', headers: { authorization: authHeader }, body }, res);
    return { statusCode, jsonBody };
  };

  const ok = await send('Bearer ' + created.token, {
    records: [{ day: '2026-12-19', tool: 'claude-code', model: 'claude', repoKey: 'bold-lab-ai/proj-alpha', tokens: { input: 1000, output: 500 }, humanTurnMinutes: [600, 615] }]
  });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.jsonBody.accepted, 1);

  // Verify raw record mapped to project p1
  const rawDocs = (await db.collection('workTelemetryRaw').get()).docs;
  assert.equal(rawDocs.length, 1);
  assert.equal(rawDocs[0].data().pid, 'p1');

  // Revoke and confirm 401
  await wt.handleTokenAction('alice@bold.ai', { action: 'revoke', id: created.record.id });
  const denied = await send('Bearer ' + created.token, { records: [{ day: '2026-12-19', tool: 'claude-code' }] });
  assert.equal(denied.statusCode, 401);
});

test('handleMemberWorkload enforces self / PI / supervisor privacy boundaries', async () => {
  const db = makeFakeDb();
  await db.collection('studies').doc('alice@bold.ai').set({ people: [{ email: 'sup@bold.ai', name: 'Sup' }] });
  await db.collection('memberWeeklyMetrics').doc('2026-W51_alice@bold.ai').set({
    weekKey: '2026-W51', email: 'alice@bold.ai', name: 'Alice', supervisors: ['sup@bold.ai'],
    totalObservedHours: 42, fullTimePct: 105, totalCommittedHours: 35, workloadFlag: 'on_track'
  });

  const wt = createWorkTracking({
    db, HttpsError: FakeHttpsError, logger: { info(){}, warn(){}, error(){} },
    isFullWrite: async (e) => e === 'pi@bold.ai',
    requireSeesProject: async () => true,
    githubApp: async () => [], GITHUB_ORG: 'bold-lab-ai',
    now: () => Date.UTC(2026, 11, 19, 12, 0, 0)
  });

  // Self can read own
  const selfRes = await wt.handleMemberWorkload('alice@bold.ai', { action: 'mine', weekKey: '2026-W51' });
  assert.equal(selfRes.current.fullTimePct, 105);

  // Supervisor can read supervisee
  const supRes = await wt.handleMemberWorkload('sup@bold.ai', { action: 'person', email: 'alice@bold.ai', weekKey: '2026-W51' });
  assert.equal(supRes.current.fullTimePct, 105);

  // Supervisor sees only supervisees in lab view
  const supLab = await wt.handleMemberWorkload('sup@bold.ai', { action: 'lab', weekKey: '2026-W51' });
  assert.equal(supLab.scope, 'supervisees');
  assert.equal(supLab.members.length, 1);

  // PI sees all in lab view
  const piLab = await wt.handleMemberWorkload('pi@bold.ai', { action: 'lab', weekKey: '2026-W51' });
  assert.equal(piLab.scope, 'all');

  // Unrelated teammate cannot read Alice's cross-project workload
  await assert.rejects(
    wt.handleMemberWorkload('teammate@bold.ai', { action: 'person', email: 'alice@bold.ai', weekKey: '2026-W51' }),
    { code: 'permission-denied' }
  );
  await assert.rejects(
    wt.handleMemberWorkload('teammate@bold.ai', { action: 'lab', weekKey: '2026-W51' }),
    { code: 'permission-denied' }
  );
});

test('bold-work-reporter hashes external repos and aggregates Claude Code + Codex JSONL metadata only', async () => {
  const rep = await import('../scripts/bold-work-reporter.mjs');
  assert.equal(rep.normalizeRemoteToRepoKey('git@github.com:bold-lab-ai/proj-alpha.git', 'bold-lab-ai', 's1'), 'bold-lab-ai/proj-alpha');
  const ext = rep.normalizeRemoteToRepoKey('git@github.com:private-user/secret-repo.git', 'bold-lab-ai', 's1');
  assert.match(ext, /^ext:[0-9a-f]{10}$/);
  assert.equal(ext.includes('secret-repo'), false);

  const lines = [
    JSON.stringify({ type: 'user', timestamp: '2026-12-19T10:00:00Z', cwd: '/tmp/p1', message: { content: 'SECRET PROMPT' } }),
    JSON.stringify({ type: 'assistant', timestamp: '2026-12-19T10:01:00Z', cwd: '/tmp/p1', message: { model: 'claude-sonnet-4-6', usage: { input_tokens: 2000, output_tokens: 400, cache_read_input_tokens: 10000 } } })
  ];
  const evs = rep.extractEventsFromLines(lines, 'claude-code', () => 'bold-lab-ai/proj-alpha');
  const recs = rep.aggregateRecords(evs, '2026-12-14');
  assert.equal(recs.length, 1);
  assert.equal(recs[0].tokens.input, 2000);
  assert.equal(recs[0].tokens.output, 400);
  assert.deepEqual(recs[0].humanTurnMinutes, [600]);
  assert.equal(JSON.stringify(recs).includes('SECRET PROMPT'), false);
});
