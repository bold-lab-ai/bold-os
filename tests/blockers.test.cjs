'use strict';
// Project Decision Blockers tests:
// - Shared pure model (functions/blockers.js)
// - Backend pipeline (functions/project-blockers.js) with in-memory mock db
// - MCP / Jude action layer (functions/agent-actions.js & functions/api-actions.js)
// - Firestore rules & client contract checks
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const B = require('../functions/blockers.js');
const createProjectBlockers = require('../functions/project-blockers.js');
const { prNumberOf, newPrLink } = createProjectBlockers;
const agentActions = require('../functions/agent-actions.js');
const apiActions = require('../functions/api-actions.js');
const branchLib = require('../functions/branches.js');
const agentVia = require('../functions/agent-via.js');
const { BOARD: BOLD_OS_BOARD } = require('../functions/os-report.js');
const { seed: seedPrompt } = require('../functions/prompts.js');

const ROOT = path.join(__dirname, '..');

// ---------- In-memory Firestore mock ----------
function deepGet(obj, dotted){
  const parts = dotted.split('.');
  let cur = obj;
  for (const p of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return cur;
}
function deepSet(obj, dotted, val){
  const parts = dotted.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (!cur[p] || typeof cur[p] !== 'object') cur[p] = {};
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = val;
}
function applyPatch(target, patch){
  const out = structuredClone(target || {});
  for (const [k, v] of Object.entries(patch || {})) {
    if (k.includes('.')) deepSet(out, k, structuredClone(v));
    else out[k] = structuredClone(v);
  }
  return out;
}
function cloneDoc(data){
  return data === undefined ? undefined : structuredClone(data);
}
function makeDb(initial){
  const store = new Map();
  for (const [k, v] of Object.entries(initial || {})) {
    store.set(k, structuredClone(v));
  }
  let seq = 0;
  function makeDocRef(docPath){
    const id = docPath.split('/').pop();
    return {
      id,
      path: docPath,
      collection: (sub) => makeColRef(docPath + '/' + sub),
      get: async () => ({
        id,
        ref: makeDocRef(docPath),
        exists: store.has(docPath),
        data: () => cloneDoc(store.get(docPath))
      }),
      set: async (data, opts) => {
        if (opts && opts.merge && store.has(docPath)) {
          store.set(docPath, applyPatch(store.get(docPath), data));
        } else {
          store.set(docPath, structuredClone(data));
        }
      },
      create: async (data) => {
        if (store.has(docPath)) {
          const err = new Error('Document already exists: ' + docPath);
          err.code = 6;
          throw err;
        }
        store.set(docPath, structuredClone(data));
      },
      update: async (patch) => {
        if (!store.has(docPath)) {
          const err = new Error('No document to update: ' + docPath);
          err.code = 5;
          throw err;
        }
        store.set(docPath, applyPatch(store.get(docPath), patch));
      },
      delete: async () => { store.delete(docPath); }
    };
  }
  function makeQuery(colPath, filters, order, lim){
    const prefix = colPath + '/';
    const run = async () => {
      let docs = [];
      for (const [k, v] of store.entries()) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        if (rest.includes('/')) continue; // direct children only
        const ok = filters.every(([field, op, expected]) => {
          const actual = deepGet(v, field);
          if (op === '==') return actual === expected;
          if (op === 'array-contains') return Array.isArray(actual) && actual.includes(expected);
          throw new Error('Unsupported mock query op: ' + op);
        });
        if (!ok) continue;
        const ref = makeDocRef(k);
        docs.push({ id: ref.id, ref, exists: true, data: () => cloneDoc(v) });
      }
      if (order) {
        const [field, dir] = order;
        docs.sort((a, b) => {
          const av = Number(deepGet(a.data(), field)) || 0;
          const bv = Number(deepGet(b.data(), field)) || 0;
          return dir === 'desc' ? bv - av : av - bv;
        });
      }
      if (typeof lim === 'number') docs = docs.slice(0, lim);
      return { docs, empty: docs.length === 0, size: docs.length };
    };
    return {
      where: (field, op, val) => makeQuery(colPath, filters.concat([[field, op, val]]), order, lim),
      orderBy: (field, dir) => makeQuery(colPath, filters, [field, dir || 'asc'], lim),
      limit: (n) => makeQuery(colPath, filters, order, n),
      get: run
    };
  }
  function makeColRef(colPath){
    const q = makeQuery(colPath, [], null, null);
    return Object.assign(q, {
      doc: (id) => makeDocRef(colPath + '/' + (id || ('auto' + (++seq).toString().padStart(4, '0'))))
    });
  }
  return {
    store,
    doc: makeDocRef,
    collection: makeColRef,
    raw: (p) => store.get(p)
  };
}

class MockHttpsError extends Error {
  constructor(code, message){
    super(message);
    this.code = code;
  }
}

function makeHarness(initial, overrides){
  overrides = overrides || {};
  const db = makeDb(initial);
  const delivered = [];
  const activities = [];
  const slackPosts = [];
  const buildCalls = [];
  const completeCalls = [];
  let numSeq = 100;
  let nowVal = overrides.nowVal || 1700000000000;

  const people = Object.assign({
    'pi@example.com': 'Pat PI',
    'admin@example.com': 'Ada Admin',
    'lead@example.com': 'Lee Lead',
    'owner@example.com': 'Ora Owner',
    'alice@example.com': 'Alice Member',
    'bob@example.com': 'Bob Member'
  }, overrides.people || {});

  const pis = overrides.pis || ['pi@example.com'];
  const admins = overrides.admins || ['admin@example.com'];
  const exec = new Set(pis.concat(admins));

  const requestColumn = (open, doing, closedAt, at, nowMs) => {
    if (open) return { column: 'review', since: at || nowMs };
    if (doing) return { column: 'doing', since: closedAt || at || nowMs };
    if (closedAt) return { column: 'done', since: closedAt };
    return null;
  };

  const pass = (_opts, fn) => fn;
  const mod = createProjectBlockers({
    db,
    onCall: pass,
    onSchedule: pass,
    onDocumentWritten: pass,
    plainOnDocumentWritten: pass,
    FieldValue: { serverTimestamp: () => nowVal },
    HttpsError: MockHttpsError,
    logger: { info(){}, warn(){}, error(){} },
    callerEmail: (req) => String((req && req.auth && req.auth.token && req.auth.token.email) || '').toLowerCase(),
    isFullWrite: async (email) => exec.has(String(email || '').toLowerCase()),
    access: {
      requireAccess: async () => true,
      can: async () => true
    },
    requireSeesProject: async () => true,
    seesProject: async () => true,
    rolesEmails: async (role) => (role === 'pis' ? pis : role === 'admins' ? admins : []),
    nameOf: async (e) => people[String(e || '').toLowerCase()] || String(e || '').split('@')[0],
    emailForSlackId: async (id) => overrides.slackEmails ? overrides.slackEmails[id] || '' : '',
    deliver: async (emails, msg) => { delivered.push({ emails, msg }); },
    pilotSlack: async (_tok, key, label, msg) => { slackPosts.push({ key, label, msg }); },
    slackFetch: async () => ({ ok: true }),
    SLACK_BOT_TOKEN: { value: () => 'xoxb-test' },
    GITHUB_APP: { value: () => '' },
    BOLD_LLM_KEY: { value: () => '' },
    API_KEYS_SECRET: { value: () => '' },
    numberFor: async () => ++numSeq,
    logActivity: async (pid, entries) => { activities.push({ pid, entries }); },
    pageOwners: overrides.pageOwners || {
      read: async () => ({ owners: { 'guides/test-guide': [{ email: 'owner@example.com', name: 'Ora Owner' }] } }),
      ownersOf: async (owners, pages) => {
        const out = [];
        for (const p of pages) {
          for (const o of (owners[p.key] || [])) out.push(o);
        }
        return out;
      }
    },
    guideArea: () => 'guides',
    projectPageUrl: (pid, boardId) => 'https://os.bold-lab.ai/project.html#id=' + encodeURIComponent(pid) + (boardId ? '&board=' + encodeURIComponent(boardId) : ''),
    readProjectCard: async (cardId, boardId) => {
      const p = boardId ? 'boards/' + boardId + '/cards/' + cardId : 'projects/' + cardId;
      return db.doc(p).get();
    },
    startBuildForCard: overrides.startBuildForCard || (async (arg) => { buildCalls.push(arg); }),
    sofyaEndpoint: async () => ({ url: 'https://llm.test', model: 'S', key: 'K' }),
    prompts: { get: async (k) => seedPrompt(k) },
    SITE_URL: 'https://os.bold-lab.ai/',
    requestColumn,
    PIS_ADMINS: 'PIs and admins',
    branchLib,
    agentVia,
    slashBoard: async () => ({ id: 'proj1', ws: { slackChannel: 'proj-alpha' } }),
    complete: overrides.complete || (async (arg) => {
      completeCalls.push(arg);
      return { message: { content: JSON.stringify({ raise: false }) } };
    }),
    now: () => nowVal
  });

  return { db, mod, delivered, activities, slackPosts, buildCalls, completeCalls, setNow: (t) => { nowVal = t; }, getNow: () => nowVal };
}

// =========================================================================
// 1. BoldBlockersModel (functions/blockers.js)
// =========================================================================
test('BoldBlockersModel: normalizeSettings defaults and clamps stalledDays', () => {
  const def = B.normalizeSettings(null);
  assert.deepEqual(def, {
    triggers: {
      boardLabels: true,
      stalledCards: false,
      stalledDays: 7,
      conversations: false,
      slashAndAgents: true
    },
    approverMode: 'scope',
    outputMode: 'auto'
  });

  const low = B.normalizeSettings({ triggers: { stalledDays: 1, boardLabels: false }, approverMode: 'invalid', outputMode: 'nope' });
  assert.equal(low.triggers.stalledDays, 2);
  assert.equal(low.triggers.boardLabels, false);
  assert.equal(low.approverMode, 'scope');
  assert.equal(low.outputMode, 'auto');

  const high = B.normalizeSettings({ triggers: { stalledDays: 999, stalledCards: true, conversations: true }, approverMode: 'named', outputMode: 'site_proposal' });
  assert.equal(high.triggers.stalledDays, 60);
  assert.equal(high.triggers.stalledCards, true);
  assert.equal(high.triggers.conversations, true);
  assert.equal(high.approverMode, 'named');
  assert.equal(high.outputMode, 'site_proposal');

  assert.equal(B.clampDays(0), 7);
  assert.equal(B.clampDays('abc'), 7);
  assert.equal(B.clampDays(14.6), 15);
  assert.equal(B.clampDays(-5), 2);
});

test('BoldBlockersModel: blocker labels and hasBlockerSignal', () => {
  for (const label of ['blocker', 'BLOCKER', 'blocked', 'bottleneck', 'decision-blocker', 'decision_blocker', 'decision blocker', '  Blocked  ']) {
    assert.equal(B.isBlockerLabel(label), true, label);
  }
  for (const label of ['bug', 'good first issue', 'unblocked', 'block', 'priority', '']) {
    assert.equal(B.isBlockerLabel(label), false, label);
  }
  assert.equal(B.hasBlockerSignal({ column: 'todo', labels: ['blocker'] }), true);
  assert.equal(B.hasBlockerSignal({ column: 'doing', labels: ['bug', 'decision-blocker'] }), true);
  assert.equal(B.hasBlockerSignal({ column: 'done', labels: ['blocker'] }), false);
  assert.equal(B.hasBlockerSignal({ column: 'todo', labels: ['bug'] }), false);
  assert.equal(B.hasBlockerSignal(null), false);
});

test('BoldBlockersModel: isStalledCard checks doing/review and threshold', () => {
  const now = 100 * B.DAY_MS;
  assert.equal(B.isStalledCard({ column: 'doing', movedAt: now - 7 * B.DAY_MS }, now, 7), true);
  assert.equal(B.isStalledCard({ column: 'review', updatedAt: now - 8 * B.DAY_MS }, now, 7), true);
  assert.equal(B.isStalledCard({ column: 'doing', at: now - 6 * B.DAY_MS }, now, 7), false);
  assert.equal(B.isStalledCard({ column: 'todo', movedAt: now - 30 * B.DAY_MS }, now, 7), false);
  assert.equal(B.isStalledCard({ column: 'done', movedAt: now - 30 * B.DAY_MS }, now, 7), false);
  assert.equal(B.isStalledCard({ column: 'doing' }, now, 7), false);
});

test('BoldBlockersModel: defaultOutputForKind and resolvedOutput', () => {
  assert.equal(B.defaultOutputForKind('code', ''), 'github_pr');
  assert.equal(B.defaultOutputForKind('policy', ''), 'site_proposal');
  assert.equal(B.defaultOutputForKind('other', 'guides/x'), 'site_proposal');
  assert.equal(B.defaultOutputForKind('resource', ''), 'board_card');
  assert.equal(B.defaultOutputForKind('other', ''), 'board_card');

  // Auto mode respects chosen override, else default
  const auto = B.normalizeSettings({ outputMode: 'auto' });
  assert.equal(B.resolvedOutput({ kind: 'code' }, auto, ''), 'github_pr');
  assert.equal(B.resolvedOutput({ kind: 'code' }, auto, 'site_proposal'), 'site_proposal');

  // Locked mode ignores chosen override
  const locked = B.normalizeSettings({ outputMode: 'board_card' });
  assert.equal(B.resolvedOutput({ kind: 'code' }, locked, 'github_pr'), 'board_card');
  assert.equal(B.resolvedOutput({ kind: 'policy' }, locked, 'site_proposal'), 'board_card');
});

test('BoldBlockersModel: canApprove across all 4 modes and self-approval rules', () => {
  const openCode = { status: 'open', kind: 'code', by: { email: 'alice@example.com' }, approverEmail: 'bob@example.com', approverName: 'Bob' };
  const openRes = { status: 'open', kind: 'resource', by: { email: 'lead@example.com' } };
  const selfCode = { status: 'open', kind: 'code', by: { email: 'owner@example.com' } };

  // Already decided
  assert.equal(B.canApprove({ status: 'approved' }, { email: 'pi@example.com', fullWrite: true }, {}).ok, false);
  // Signed out
  assert.equal(B.canApprove(openCode, { email: '', fullWrite: false }, {}).ok, false);
  // fullWrite always allowed even on self
  assert.equal(B.canApprove({ status: 'open', kind: 'code', by: { email: 'pi@example.com' } }, { email: 'pi@example.com', fullWrite: true }, { approverMode: 'exec' }).ok, true);

  // scope mode
  assert.equal(B.canApprove(openCode, { email: 'owner@example.com', isPageOwner: true }, { approverMode: 'scope' }).ok, true);
  assert.equal(B.canApprove(selfCode, { email: 'owner@example.com', isPageOwner: true }, { approverMode: 'scope' }).ok, false); // self blocked
  assert.equal(B.canApprove(openCode, { email: 'lead@example.com', isLead: true }, { approverMode: 'scope' }).ok, false); // lead can't approve code
  assert.equal(B.canApprove({ status: 'open', kind: 'resource', by: { email: 'alice@example.com' } }, { email: 'lead@example.com', isLead: true }, { approverMode: 'scope' }).ok, true);
  assert.equal(B.canApprove(openRes, { email: 'lead@example.com', isLead: true }, { approverMode: 'scope' }).ok, false); // self blocked

  // exec mode
  assert.equal(B.canApprove(openCode, { email: 'owner@example.com', isPageOwner: true, isLead: true }, { approverMode: 'exec' }).ok, false);
  assert.equal(B.canApprove(openCode, { email: 'admin@example.com', fullWrite: true }, { approverMode: 'exec' }).ok, true);

  // project_lead mode
  assert.equal(B.canApprove(openCode, { email: 'lead@example.com', isLead: true }, { approverMode: 'project_lead' }).ok, true);
  assert.equal(B.canApprove(openRes, { email: 'lead@example.com', isLead: true }, { approverMode: 'project_lead' }).ok, false); // self blocked
  assert.equal(B.canApprove(openCode, { email: 'alice@example.com', isLead: false }, { approverMode: 'project_lead' }).ok, false);

  // named mode
  assert.equal(B.canApprove(openCode, { email: 'bob@example.com' }, { approverMode: 'named' }).ok, true);
  assert.equal(B.canApprove(openCode, { email: 'alice@example.com' }, { approverMode: 'named' }).ok, false);
  assert.equal(B.canApprove({ status: 'open', kind: 'code', by: { email: 'bob@example.com' }, approverEmail: 'bob@example.com' }, { email: 'bob@example.com' }, { approverMode: 'named' }).ok, false);
  assert.equal(B.canApprove({ status: 'open', kind: 'code', by: { email: 'alice@example.com' } }, { email: 'lead@example.com', isLead: true }, { approverMode: 'named' }).ok, false);
});

test('BoldBlockersModel: canWithdraw, stripEmails, and prCardForBlocker', () => {
  const b = { status: 'open', by: { email: 'alice@example.com' } };
  assert.equal(B.canWithdraw(b, 'alice@example.com', false, false), true);
  assert.equal(B.canWithdraw(b, 'bob@example.com', false, true), true);
  assert.equal(B.canWithdraw(b, 'pi@example.com', true, false), true);
  assert.equal(B.canWithdraw(b, 'bob@example.com', false, false), false);
  assert.equal(B.canWithdraw({ status: 'approved', by: { email: 'alice@example.com' } }, 'alice@example.com', true, true), false);

  assert.equal(B.stripEmails('Ask alice@example.com or @[Bob](U12345)'), 'Ask [email] or @Bob');

  const card = B.prCardForBlocker({
    title: 'Fix login for alice@example.com',
    projectTitle: 'Alpha',
    kind: 'code',
    summary: 'Blocked on bob@example.com and @[Ada](U99)',
    proposedFix: 'Update auth callback'
  }, {
    num: 142,
    blockerUrl: 'https://os.bold-lab.ai/project.html#id=proj1&tab=blockers&blocker=b1',
    decisionNote: 'Ping carol@example.com after merge',
    approverName: 'Pat PI'
  });
  assert.match(card.title, /^Unblock Alpha: Fix login for \[email\]$/);
  assert.match(card.notes, /\(#142\)/);
  assert.doesNotMatch(card.title + card.notes, /@bold\.ai/);
  assert.match(card.notes, /@Ada/);
});

// =========================================================================
// 2. Backend pipeline (functions/project-blockers.js)
// =========================================================================
test('projectBlocker raise: stores num, computes approvers, notifies, logs activity', async () => {
  const h = makeHarness({
    'projectWorkspaces/proj1': { cardId: 'proj1', title: 'Alpha', slackChannel: 'proj-alpha', members: ['alice@example.com', 'lead@example.com'] },
    'projects/proj1': { title: 'Alpha', submittedBy: { email: 'lead@example.com' } }
  });

  const res = await h.mod.projectBlocker({
    auth: { token: { email: 'alice@example.com' } },
    data: {
      action: 'raise',
      projectId: 'proj1',
      title: 'Need export button on board',
      summary: 'Team cannot export CSV for review',
      proposedFix: 'Add CSV export button',
      kind: 'code',
      targetPage: 'guides/test-guide'
    }
  });

  assert.equal(res.status, 'open');
  assert.equal(res.num, 101);
  const doc = h.db.raw('projectBlockers/' + res.id);
  assert.equal(doc.num, 101);
  assert.equal(doc.projectCardId, 'proj1');
  assert.equal(doc.by.email, 'alice@example.com');
  assert.deepEqual(doc.approverEmails.sort(), ['admin@example.com', 'owner@example.com', 'pi@example.com']);
  assert.equal(h.delivered.length, 1);
  assert.equal(h.delivered[0].msg.feature, 'blocker-approval');
  assert.deepEqual(h.delivered[0].emails.sort(), ['admin@example.com', 'owner@example.com', 'pi@example.com']);
  assert.equal(h.activities.length, 1);
  assert.match(h.activities[0].entries[0].text, /#101/);
  assert.equal(h.slackPosts.length, 1);
  assert.equal(h.slackPosts[0].key, 'project-blockers');
});

test('projectBlocker approve (github_pr): creates BOLD.OS card, conversation, starts build, notifies raiser', async () => {
  const h = makeHarness({
    'projectWorkspaces/proj1': { cardId: 'proj1', title: 'Alpha', members: ['alice@example.com'] },
    'projects/proj1': { title: 'Alpha', submittedBy: { email: 'lead@example.com' } },
    [`projectWorkspaces/${BOLD_OS_BOARD}`]: { cardId: BOLD_OS_BOARD, title: 'BOLD OS', work: { on: true, repos: ['bold-os'] } }
  });

  const raised = await h.mod.projectBlocker({
    auth: { token: { email: 'alice@example.com' } },
    data: { action: 'raise', projectId: 'proj1', title: 'Add dark mode fix', summary: 'Broken contrast', kind: 'code' }
  });

  const approved = await h.mod.projectBlocker({
    auth: { token: { email: 'pi@example.com' } },
    data: { action: 'approve', id: raised.id, outputMode: 'github_pr', decisionNote: 'Ship with minimal CSS' }
  });

  assert.equal(approved.status, 'approved');
  assert.equal(approved.output.mode, 'github_pr');
  assert.equal(approved.output.buildStarted, true);
  assert.ok(approved.output.osCardId);
  assert.ok(approved.output.osCardNum);
  assert.match(approved.output.osCardUrl, /tab=work&card=/);

  const osCard = h.db.raw(`projectWorkspaces/${BOLD_OS_BOARD}/work/${approved.output.osCardId}`);
  assert.ok(osCard);
  assert.deepEqual(osCard.labels, ['blocker']);
  assert.equal(osCard.column, 'todo');

  const conv = h.db.raw(`conversations/cm-card-${BOLD_OS_BOARD}-${approved.output.osCardId}`);
  assert.ok(conv);
  assert.equal(conv.project, BOLD_OS_BOARD);
  assert.equal(conv.private, false);

  assert.equal(h.buildCalls.length, 1);
  assert.equal(h.buildCalls[0].cardId, approved.output.osCardId);

  const decidedNote = h.delivered.find((d) => d.msg.feature === 'blocker-decided');
  assert.ok(decidedNote);
  assert.deepEqual(decidedNote.emails, ['alice@example.com']);
});

test('projectBlocker approve (github_pr): handles build runner failure gracefully without losing card', async () => {
  const h = makeHarness({
    'projectWorkspaces/proj1': { cardId: 'proj1', title: 'Alpha' },
    'projects/proj1': { title: 'Alpha' },
    [`projectWorkspaces/${BOLD_OS_BOARD}`]: { cardId: BOLD_OS_BOARD, title: 'BOLD OS', work: { on: true } }
  }, {
    startBuildForCard: async () => { throw new Error('Runner quota exceeded'); }
  });

  const raised = await h.mod.projectBlocker({
    auth: { token: { email: 'alice@example.com' } },
    data: { action: 'raise', projectId: 'proj1', title: 'Retry build failure', kind: 'code' }
  });
  const approved = await h.mod.projectBlocker({
    auth: { token: { email: 'pi@example.com' } },
    data: { action: 'approve', id: raised.id, outputMode: 'github_pr' }
  });

  assert.equal(approved.status, 'approved');
  assert.equal(approved.output.buildStarted, false);
  assert.match(approved.output.buildError, /Runner quota exceeded/);
  assert.ok(h.db.raw(`projectWorkspaces/${BOLD_OS_BOARD}/work/${approved.output.osCardId}`));
});

test('projectBlocker approve (site_proposal): creates numbered draft branch and proposalUrl', async () => {
  const h = makeHarness({
    'projectWorkspaces/proj1': { cardId: 'proj1', title: 'Alpha' },
    'projects/proj1': { title: 'Alpha' }
  });

  const raised = await h.mod.projectBlocker({
    auth: { token: { email: 'alice@example.com' } },
    data: { action: 'raise', projectId: 'proj1', title: 'Clarify review rule', kind: 'policy', targetPage: 'guides/test-guide' }
  });
  const approved = await h.mod.projectBlocker({
    auth: { token: { email: 'pi@example.com' } },
    data: { action: 'approve', id: raised.id, outputMode: 'site_proposal' }
  });

  assert.equal(approved.status, 'approved');
  assert.equal(approved.output.mode, 'site_proposal');
  assert.ok(approved.output.branchId);
  assert.ok(approved.output.branchNum);
  assert.equal(approved.output.proposalUrl, `https://os.bold-lab.ai/proposal.html?b=${approved.output.branchId}`);

  const branch = h.db.raw('branches/' + approved.output.branchId);
  assert.equal(branch.status, 'draft');
  assert.equal(branch.openedAsDraft, true);
  assert.deepEqual(branch.pages, ['guides/test-guide']);
  assert.deepEqual(branch.contributors, ['pi@example.com']);
  assert.equal(branch.num, approved.output.branchNum);
});

test('onProjectCardBlocker: auto-raises on blocker label, syncs PR link, resolves on done', async () => {
  const h = makeHarness({
    'settings/blockers': { triggers: { boardLabels: true } },
    'projectWorkspaces/proj1': { cardId: 'proj1', title: 'Alpha' },
    'projects/proj1': { title: 'Alpha' },
    [`projectWorkspaces/${BOLD_OS_BOARD}`]: { cardId: BOLD_OS_BOARD, title: 'BOLD OS', work: { on: true } }
  });

  // 1. Add blocker label to project card
  await h.mod.onProjectCardBlocker({
    params: { pid: 'proj1', cardId: 'c1' },
    data: {
      before: { exists: true, data: () => ({ title: 'Cluster job fails', labels: ['bug'], column: 'doing' }) },
      after: { exists: true, data: () => ({ title: 'Cluster job fails', notes: 'OOM on node 2', labels: ['bug', 'blocker'], column: 'doing', kind: 'code', updatedBy: 'alice@example.com' }) }
    }
  });
  const bid = 'card-proj1-c1';
  const raised = h.db.raw('projectBlockers/' + bid);
  assert.ok(raised);
  assert.equal(raised.source, 'board_label');
  assert.equal(raised.status, 'open');
  assert.ok(raised.num);

  // 2. Approve on BOLD.OS board
  const approved = await h.mod.projectBlocker({
    auth: { token: { email: 'pi@example.com' } },
    data: { action: 'approve', id: bid, outputMode: 'board_card' }
  });
  const osCardId = approved.output.osCardId;

  // 3. Jude adds draft PR link to BOLD.OS card
  await h.mod.onProjectCardBlocker({
    params: { pid: BOLD_OS_BOARD, cardId: osCardId },
    data: {
      before: { exists: true, data: () => ({ column: 'doing', links: [] }) },
      after: { exists: true, data: () => ({ column: 'review', links: [{ type: 'pr', url: 'https://github.com/bold-lab-ai/bold-os/pull/777', ref: 'bold-os#777' }] }) }
    }
  });
  const withPr = h.db.raw('projectBlockers/' + bid);
  assert.equal(withPr.output.prUrl, 'https://github.com/bold-lab-ai/bold-os/pull/777');
  assert.equal(withPr.output.prNumber, 777);

  // 4. BOLD.OS card moves to done -> auto-resolves blocker
  await h.mod.onProjectCardBlocker({
    params: { pid: BOLD_OS_BOARD, cardId: osCardId },
    data: {
      before: { exists: true, data: () => ({ column: 'review', links: [{ type: 'pr', url: 'https://github.com/bold-lab-ai/bold-os/pull/777' }] }) },
      after: { exists: true, data: () => ({ column: 'done', links: [{ type: 'pr', url: 'https://github.com/bold-lab-ai/bold-os/pull/777' }] }) }
    }
  });
  const resolved = h.db.raw('projectBlockers/' + bid);
  assert.equal(resolved.status, 'resolved');
  assert.ok(resolved.resolvedAt);
});

test('onConversationPostBlockerWatch & onConversationBlockerWatch: opening post and replies', async () => {
  const h = makeHarness({
    'settings/blockers': { triggers: { conversations: true } },
    'projectWorkspaces/proj1': { cardId: 'proj1', title: 'Alpha', oneLiner: 'Cool research' },
    'projects/proj1': { title: 'Alpha' },
    'conversations/c1': {
      project: 'proj1', private: false, source: 'site', createdBy: 'alice@example.com',
      name: 'Alice Member', title: 'Blocked on dataset permission', body: 'We have been stuck for two weeks waiting on a decision from PI.'
    }
  }, {
    complete: async () => ({
      message: {
        content: JSON.stringify({
          raise: true,
          title: 'Dataset permission decision needed',
          kind: 'resource',
          summary: 'Team blocked waiting on dataset access.',
          proposedFix: 'Approve shared dataset access.'
        })
      }
    })
  });

  // Opening post with 0 replies raises blocker
  await h.mod.onConversationPostBlockerWatch({
    params: { cid: 'c1' },
    data: {
      before: { exists: false, data: () => null },
      after: { exists: true, data: () => h.db.raw('conversations/c1') }
    }
  });
  const b = h.db.raw('projectBlockers/conv-c1');
  assert.ok(b);
  assert.equal(b.source, 'conversation');
  assert.equal(b.byAgent.agent, 'sofya');
  assert.equal(b.title, 'Dataset permission decision needed');

  // Subsequent reply on same conversation is idempotent (no duplicate)
  const deliveredBefore = h.delivered.length;
  await h.mod.onConversationBlockerWatch({
    params: { cid: 'c1', mid: 'm1' },
    data: {
      before: { exists: false, data: () => null },
      after: { exists: true, data: () => ({ source: 'site', createdBy: 'bob@example.com', body: 'Still completely blocked on this permission decision!' }) }
    }
  });
  assert.equal(h.delivered.length, deliveredBefore);
});

test('scanProjectBlockers: raises stalled-card blockers idempotently', async () => {
  const now = 100 * B.DAY_MS;
  const h = makeHarness({
    'settings/blockers': { triggers: { stalledCards: true, stalledDays: 5 } },
    'projectWorkspaces/proj1': { cardId: 'proj1', title: 'Alpha', work: { on: true } },
    'projects/proj1': { title: 'Alpha' },
    'projectWorkspaces/proj1/work/sc1': { title: 'Review benchmark', column: 'doing', movedAt: now - 10 * B.DAY_MS, kind: 'code' },
    'projectWorkspaces/proj1/work/fresh': { title: 'Fresh card', column: 'doing', movedAt: now - 2 * B.DAY_MS, kind: 'code' }
  }, { nowVal: now });

  const first = await h.mod.scanProjectBlockers({ auth: { token: { email: 'pi@example.com' } }, data: {} });
  assert.deepEqual(first, { scanned: 2, raised: 1 });
  assert.ok(h.db.raw('projectBlockers/stalled-proj1-sc1'));
  assert.equal(h.db.raw('projectBlockers/stalled-proj1-fresh'), undefined);

  const second = await h.mod.scanProjectBlockers({ auth: { token: { email: 'pi@example.com' } }, data: {} });
  assert.deepEqual(second, { scanned: 2, raised: 0 });
});

test('blockerRequestItems: visibility filtering and column mapping', async () => {
  const now = 100 * B.DAY_MS;
  const h = makeHarness({
    'projectBlockers/b1': { projectId: 'proj1', projectCardId: 'proj1', projectTitle: 'Alpha', title: 'Open one', status: 'open', by: { email: 'alice@example.com', name: 'Alice' }, approverEmails: ['pi@example.com'], waitingOnExec: true, at: now - 1000 },
    'projectBlockers/b2': { projectId: 'proj1', projectCardId: 'proj1', projectTitle: 'Alpha', title: 'Approved one', status: 'approved', by: { email: 'bob@example.com', name: 'Bob' }, approverEmails: ['owner@example.com'], decidedAt: now - 500, at: now - 2000 },
    'projectBlockers/b3': { projectId: 'proj1', projectCardId: 'proj1', projectTitle: 'Alpha', title: 'Resolved one', status: 'resolved', by: { email: 'alice@example.com', name: 'Alice' }, approverEmails: ['pi@example.com'], resolvedAt: now - 100, at: now - 3000 }
  }, { nowVal: now });

  const person = (email, name) => ({ email, name });

  const execItems = await h.mod.blockerRequestItems('pi@example.com', true, person, now);
  assert.equal(execItems.length, 3);
  const byId = Object.fromEntries(execItems.map((x) => [x.ref, x]));
  assert.equal(byId['projectBlockers/b1'].column, 'review');
  assert.equal(byId['projectBlockers/b2'].column, 'doing');
  assert.equal(byId['projectBlockers/b3'].column, 'done');

  const aliceItems = await h.mod.blockerRequestItems('alice@example.com', false, person, now);
  assert.deepEqual(aliceItems.map((x) => x.ref).sort(), ['projectBlockers/b1', 'projectBlockers/b3']);

  const ownerItems = await h.mod.blockerRequestItems('owner@example.com', false, person, now);
  assert.deepEqual(ownerItems.map((x) => x.ref), ['projectBlockers/b2']);
});

test('pure helpers: prNumberOf and newPrLink', () => {
  assert.equal(prNumberOf({ ref: 'bold-lab-ai/bold-os#42' }), 42);
  assert.equal(prNumberOf({ url: 'https://github.com/bold-lab-ai/bold-os/pull/99/files' }), 99);
  assert.equal(prNumberOf({ url: 'https://example.com/nope' }), 0);
  assert.equal(newPrLink({ links: [{ type: 'pr', url: 'https://g/pull/1' }] }, { links: [{ type: 'pr', url: 'https://g/pull/1' }, { type: 'pr', url: 'https://g/pull/2' }] }).url, 'https://g/pull/2');
  assert.equal(newPrLink({ links: [{ type: 'pr', url: 'https://g/pull/1' }] }, { links: [{ type: 'pr', url: 'https://g/pull/1' }] }), null);
});

// =========================================================================
// 3. MCP & Jude action layer (agent-actions.js & api-actions.js)
// =========================================================================
test('agent-actions: blockers list skips approval while write actions require it', () => {
  const tool = { name: 'blockers', write: true };
  assert.equal(agentActions.acts(tool, { action: 'list' }), false);
  for (const act of ['raise', 'approve', 'decline', 'withdraw', 'resolve']) {
    assert.equal(agentActions.acts(tool, { action: act }), true, act);
    assert.ok(agentActions.titleOf('blockers', { action: act }));
    assert.ok(agentActions.warnOf(tool, { action: act }));
  }
});

test('api-actions: blockers list strips all emails and builds correct project URL', async () => {
  const db = makeDb({
    'projectBlockers/blk1': {
      projectId: 'proj1',
      projectCardId: 'card99',
      boardId: 'iclr27',
      projectTitle: 'Alpha for alice@example.com',
      title: 'Fix auth bob@example.com',
      kind: 'code',
      status: 'open',
      summary: 'Contact carol@example.com or @[Dan](U123)',
      proposedFix: 'Patch code',
      decisionNote: '',
      by: { email: 'alice@example.com', name: 'Alice' },
      approverEmails: ['pi@example.com'],
      approvers: [{ email: 'pi@example.com', name: 'Pat PI' }],
      decidedBy: { email: 'admin@example.com', name: 'Ada Admin' },
      output: { osCardUrl: 'https://os.bold-lab.ai/x', ownerEmail: 'secret@example.com', note: 'hi eve@example.com' },
      at: 123456
    }
  });
  const actions = apiActions({
    db,
    access: { can: async () => true },
    isFullWrite: async () => true,
    lab: { workspaces: async () => [] },
    url: (p) => 'https://os.bold-lab.ai/' + p,
    act: async () => ({}),
    asUser: async () => ({}),
    httpError: (s, m) => Object.assign(new Error(m), { status: s })
  });
  const blockersTool = actions.WRITE.find((t) => t.name === 'blockers');
  assert.ok(blockersTool);
  const res = await blockersTool.run({ email: 'pi@example.com', write: true }, { action: 'list' });
  assert.equal(res.total, 1);
  const serialized = JSON.stringify(res);
  assert.doesNotMatch(serialized, /@bold\.ai/);
  assert.doesNotMatch(serialized, /ownerEmail/);
  assert.equal(res.blockers[0].url, 'https://os.bold-lab.ai/project.html#id=card99&board=iclr27&tab=blockers&blocker=blk1');
  assert.equal(res.blockers[0].decided_by, 'Ada Admin');
});

// =========================================================================
// 4. Rules & client contract checks
// =========================================================================
test('firestore.rules and client files match blocker contract', () => {
  const rules = fs.readFileSync(path.join(ROOT, 'firebase/firestore.rules'), 'utf8');
  assert.match(rules, /match \/settings\/blockers\s*\{/);
  assert.match(rules, /match \/projectBlockers\/\{id\}\s*\{/);
  assert.match(rules, /resource\.data\.get\('by',\s*\{\}\)\.get\('email',\s*''\)\.lower\(\)/);
  assert.doesNotMatch(rules, /resource\.data\.by\.email\.lower\(\)/);

  // Every key written by settings-blockers.js matches the settings/blockers rule allowlist
  const ruleKeysMatch = rules.match(/match \/settings\/blockers\s*\{[\s\S]*?hasOnly\(\[([^\]]+)\]\)/);
  assert.ok(ruleKeysMatch);
  const ruleKeys = ruleKeysMatch[1].split(',').map((s) => s.trim().replace(/['"]/g, ''));
  assert.deepEqual(ruleKeys, ['triggers', 'approverMode', 'outputMode', 'updatedAt', 'updatedBy']);

  const settingsJs = fs.readFileSync(path.join(ROOT, 'src/assets/js/settings-blockers.js'), 'utf8');
  const setBlock = settingsJs.match(/docRef\.set\(\{([\s\S]*?)\},\s*\{\s*merge:\s*true\s*\}\)/);
  assert.ok(setBlock);
  const writtenKeys = Array.from(setBlock[1].matchAll(/^\s*([a-zA-Z0-9_]+):/gm)).map((m) => m[1]);
  assert.deepEqual(writtenKeys, ruleKeys);

  // project-blockers.js handles decidedBy object and board_label source cleanly
  const clientJs = fs.readFileSync(path.join(ROOT, 'src/assets/js/project-blockers.js'), 'utf8');
  assert.match(clientJs, /board_label:\s*'From board card'/);
  assert.doesNotMatch(clientJs, /esc\(b\.decidedByName \|\| b\.decidedBy\)/);

  // proposal.js distinguishes unloaded (undefined) vs empty target page (null)
  const proposalJs = fs.readFileSync(path.join(ROOT, 'src/assets/js/pages/proposal.js'), 'utf8');
  assert.match(proposalJs, /q === undefined/);
});
