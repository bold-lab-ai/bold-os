'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const WM = require('../functions/work-metrics');

test('ISO week key and window boundaries align Monday–Sunday UTC', () => {
  const wk = WM.isoWeekKey(Date.UTC(2026, 11, 19, 10, 0, 0)); // Sat Dec 19, 2026
  assert.equal(wk, '2026-W51');
  assert.equal(WM.validWeekKey(wk), true);
  assert.equal(WM.validWeekKey('2026-W99'), false);
  const win = WM.weekWindow('2026-W51');
  assert.equal(win.days.length, 7);
  assert.equal(win.days[0], '2026-12-14');
  assert.equal(win.days[6], '2026-12-20');
  assert.deepEqual(WM.prevWeekKeys('2026-W51', 4), ['2026-W51', '2026-W50', '2026-W49', '2026-W48']);
});

test('GitHub noise filtering ignores lockfiles, minified assets, and bot accounts', () => {
  assert.equal(WM.isIgnoredPath('package-lock.json'), true);
  assert.equal(WM.isIgnoredPath('sub/uv.lock'), true);
  assert.equal(WM.isIgnoredPath('assets/bundle.min.js'), true);
  assert.equal(WM.isIgnoredPath('models/weights.safetensors'), true);
  assert.equal(WM.isIgnoredPath('src/train.py'), false);
  assert.equal(WM.isBotLogin('dependabot[bot]'), true);
  assert.equal(WM.isBotLogin('github-actions'), true);
  assert.equal(WM.isBotLogin('alice-bold'), false);
});

test('effectiveTokens weights cache reads down and deduplicateTelemetry avoids central double-counting', () => {
  const eff = WM.effectiveTokens({ input: 100000, output: 50000, reasoning: 10000, cacheWrite: 200000, cacheRead: 5000000 });
  // 100k + 50k + 10k + 0.1*200k (20k) + 0.02*5M (100k) = 280k
  assert.equal(eff, 280000);

  const deduped = WM.deduplicateTelemetry([
    { email: 'alice@bold.ai', day: '2026-12-19', source: 'central', endpointHost: 'llm.bold-lab.ai', model: 'qwen3', tokens: { output: 5000 } },
    { email: 'alice@bold.ai', day: '2026-12-19', source: 'local', endpointHost: 'llm.bold-lab.ai', model: 'qwen3', pid: 'p1', humanTurnMinutes: [600, 610], tokens: { output: 5000 } },
    { email: 'alice@bold.ai', day: '2026-12-19', source: 'local', endpointHost: 'api.anthropic.com', model: 'claude-sonnet', pid: 'p1', humanTurnMinutes: [700], tokens: { output: 9000 } }
  ], ['llm.bold-lab.ai']);

  assert.equal(deduped[0].skipTokensForTotals, false);
  assert.equal(deduped[1].skipTokensForTotals, true);
  assert.equal(deduped[2].skipTokensForTotals, false);
});

test('stitchSessions clusters turns within 20m, splits cross-project overlap proportionally, and detects weekend/off-hours', () => {
  // Monday Dec 14, 2026 09:00..10:00 UTC: 4 turns (3 on p1, 1 on p2) -> 60m + 5m tail = 65m
  const mon9 = Date.UTC(2026, 11, 14, 9, 0, 0);
  // Saturday Dec 19, 2026 14:00..15:00 UTC: weekend session -> 65m
  const sat14 = Date.UTC(2026, 11, 19, 14, 0, 0);
  // Tuesday Dec 15, 2026 23:00 UTC: isolated commit -> 15m off-hours
  const tue23 = Date.UTC(2026, 11, 15, 23, 0, 0);

  const res = WM.stitchSessions([
    { atMs: mon9, pid: 'p1', kind: 'turn' },
    { atMs: mon9 + 20 * 60000, pid: 'p1', kind: 'turn' },
    { atMs: mon9 + 40 * 60000, pid: 'p2', kind: 'turn' },
    { atMs: mon9 + 60 * 60000, pid: 'p1', kind: 'turn' },
    { atMs: sat14, pid: 'p1', kind: 'turn' },
    { atMs: sat14 + 20 * 60000, pid: 'p1', kind: 'turn' },
    { atMs: sat14 + 40 * 60000, pid: 'p1', kind: 'turn' },
    { atMs: sat14 + 60 * 60000, pid: 'p1', kind: 'turn' },
    { atMs: tue23, pid: 'p2', kind: 'github' }
  ]);

  assert.equal(res.sessions, 3);
  assert.equal(res.totalMinutes, 145);
  assert.equal(res.activeDays, 3);
  assert.ok(res.weekendMinutes >= 60);
  assert.ok(res.offHoursMinutes >= 10);
  // Proportional split never exceeds totalMinutes
  const sumProjects = Object.values(res.byProjectMinutes).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sumProjects - res.totalMinutes) <= 0.2);
});

test('computeProjectWeekly computes staffingDeliveryPct, observedFte, and per-member breakdown', () => {
  const wm = WM.computeProjectWeekly({
    weekKey: '2026-W51',
    pid: 'proj-1',
    members: [
      { email: 'alice@bold.ai', name: 'Alice', roles: ['Leader'], committedHours: 20, githubLinked: true },
      { email: 'bob@bold.ai', name: 'Bob', roles: ['Contributor'], committedHours: 20, githubLinked: true }
    ],
    githubDaily: [
      {
        day: '2026-12-15',
        byMember: {
          'alice@bold.ai': { commits: 5, prsOpened: 1, prsMerged: 1, prsReviewed: 2, reviewComments: 3, issuesClosed: 1, linesAdded: 200, linesDeleted: 40, eventMinutes: [540, 560, 580, 600] }
        },
        artifacts: [{ kind: 'pr', ref: 'bold-lab-ai/p1#1', state: 'merged', author: 'alice@bold.ai', title: 'Add harness' }]
      }
    ],
    telemetryRaw: [
      { email: 'alice@bold.ai', day: '2026-12-15', pid: 'proj-1', source: 'local', tool: 'claude-code', endpointHost: 'api.anthropic.com', model: 'claude', tokens: { input: 100000, output: 50000 }, humanTurnMinutes: [600, 620, 640, 660, 680, 700] }
    ],
    boardCards: [{ column: 'done', movedAt: Date.UTC(2026, 11, 15, 13, 0, 0), assigneeEmails: ['alice@bold.ai'] }],
    now: Date.UTC(2026, 11, 19, 12, 0, 0)
  });

  assert.equal(wm.totals.committedHours, 40);
  assert.equal(wm.totals.committedFte, 1);
  assert.ok(wm.totals.observedHours > 2);
  assert.equal(wm.totals.prsMerged, 1);
  assert.equal(wm.totals.cardsDone, 1);
  assert.equal(wm.members['alice@bold.ai'].tokens.effective, 150000);
  assert.equal(wm.members['bob@bold.ai'].observedHours, 0);
});

test('computeMemberWeekly classifies overworking, underworking, and incomplete_telemetry cleanly', () => {
  // Build ~50h of turns across 6 days for Alice
  const overEvents = [];
  for (let d = 0; d < 6; d++) {
    const start = Date.UTC(2026, 11, 14 + d, 9, 0, 0);
    for (let m = 0; m <= 500; m += 20) overEvents.push({ atMs: start + m * 60000, pid: 'p1', kind: 'turn' });
  }
  const alice = WM.computeMemberWeekly({
    email: 'alice@bold.ai', name: 'Alice', role: 'PhD student', weekKey: '2026-W51',
    supervisors: ['pi@bold.ai'],
    projectCommitments: [{ pid: 'p1', title: 'Sparse Attn', committedHours: 35 }],
    events: overEvents,
    telemetry: { githubLinked: true, localReporterActive: true, centralActive: false, lastHeartbeatAt: Date.now() },
    priorWeeks: [{ totalObservedHours: 49, activeDays: 6, offHoursMinutes: 60, weekendMinutes: 240, fullTimePct: 123 }]
  });
  assert.equal(alice.workloadFlag, 'overworking');
  assert.ok(alice.fullTimePct >= 120);

  // Connected telemetry with very low activity -> underworking
  const carol = WM.computeMemberWeekly({
    email: 'carol@bold.ai', name: 'Carol', role: 'PhD student', weekKey: '2026-W51',
    projectCommitments: [{ pid: 'p1', title: 'Sparse Attn', committedHours: 30 }],
    events: [{ atMs: Date.UTC(2026, 11, 15, 10, 0, 0), pid: 'p1', kind: 'turn' }],
    telemetry: { githubLinked: true, localReporterActive: true, centralActive: false, lastHeartbeatAt: Date.now() },
    priorWeeks: [{ totalObservedHours: 8, activeDays: 2, fullTimePct: 20 }]
  });
  assert.equal(carol.workloadFlag, 'underworking');
  assert.ok(carol.fullTimePct < 50);

  // Disconnected reporter -> incomplete_telemetry (not falsely labelled underworking)
  const dave = WM.computeMemberWeekly({
    email: 'dave@bold.ai', name: 'Dave', role: 'PhD student', weekKey: '2026-W51',
    projectCommitments: [{ pid: 'p1', title: 'Sparse Attn', committedHours: 25 }],
    events: [],
    telemetry: { githubLinked: true, localReporterActive: false, centralActive: false, lastHeartbeatAt: 0 },
    priorWeeks: []
  });
  assert.equal(dave.workloadFlag, 'incomplete_telemetry');
});

test('sanitizeHeartbeatPayload clamps values and rejects invalid days or huge batches', () => {
  const now = Date.UTC(2026, 11, 19, 12, 0, 0);
  const bad = WM.sanitizeHeartbeatPayload({ day: 'not-a-date' }, now);
  assert.equal(bad.ok, false);

  const ok = WM.sanitizeHeartbeatPayload({
    records: [{
      day: '2026-12-19',
      tool: 'claude-code',
      model: 'claude-sonnet-4-6',
      repoKey: 'bold-lab-ai/proj-alpha',
      endpointHost: 'https://api.anthropic.com/v1',
      tokens: { input: 50000, output: -10, cacheRead: 1000000 },
      humanTurnMinutes: [610, 600, 600, 9999, -5]
    }]
  }, now);
  assert.equal(ok.ok, true);
  assert.equal(ok.records[0].endpointHost, 'api.anthropic.com');
  assert.equal(ok.records[0].tokens.output, 0);
  assert.deepEqual(ok.records[0].humanTurnMinutes, [600, 610]);
});

test('buildRuleBasedSummary & validateSummary produce grounded fallback and preserve omitted members', () => {
  const wm = WM.computeProjectWeekly({
    weekKey: '2026-W51',
    pid: 'p1',
    members: [
      { email: 'alice@bold.ai', name: 'Alice', roles: ['Leader'], committedHours: 15, githubLinked: true },
      { email: 'bob@bold.ai', name: 'Bob', roles: ['Contributor'], committedHours: 10, githubLinked: true }
    ],
    githubDaily: [],
    telemetryRaw: [],
    boardCards: []
  });
  const fb = WM.buildRuleBasedSummary('Sparse Attn', wm, [
    { kind: 'pr', ref: 'bold-lab-ai/p1#42', state: 'merged', author: 'alice@bold.ai', title: 'Add harness' }
  ], '2026-W51');
  assert.equal(fb.writer, 'rules');
  assert.equal(fb.members.length, 2);

  // LLM omits Bob -> validateSummary restores Bob from fallback
  const merged = WM.validateSummary({
    teamOverall: { headline: 'Shipped harness.', highlights: [{ text: 'Landed harness', refs: ['bold-lab-ai/p1#42'] }], attention: [] },
    members: [{ email: 'alice@bold.ai', summary: 'Shipped harness.', accomplishments: [{ text: 'Merged PR #42', refs: ['bold-lab-ai/p1#42'] }] }]
  }, fb);
  assert.equal(merged.teamOverall.headline, 'Shipped harness.');
  assert.equal(merged.members.length, 2);
  assert.equal(merged.members.some((m) => m.email === 'bob@bold.ai'), true);
});

test('meeting attendance (project, supervision, and lab series) counts toward FT hours without double-counting', () => {
  const m = WM.meetingInWeek({ day: 'WE', time: '14:00', minutes: 60, every: 1 }, '2026-W51');
  assert.equal(m.occurs, true);
  assert.equal(m.minutes, 60);

  // Expired meeting does not count
  const expired = WM.meetingInWeek({ day: 'WE', time: '14:00', minutes: 60, every: 1, until: '2026-12-01' }, '2026-W51');
  assert.equal(expired.occurs, false);

  // Person with 3 meetings (1h project + 1h supervision + 1.5h lab series = 3.5h) + no overlapping coding
  const res = WM.computeMemberWeekly({
    email: 'sup@bold.ai', name: 'Supervisor', role: 'PhD student', weekKey: '2026-W51',
    projectCommitments: [{ pid: 'p1', title: 'Sparse Attn', committedHours: 10 }],
    events: [],
    meetings: [
      { kind: 'project', pid: 'p1', meeting: { day: 'TU', time: '10:00', minutes: 60, every: 1 } },
      { kind: 'supervision', meeting: { day: 'WE', time: '14:00', minutes: 60, every: 1 } },
      { kind: 'lab', meeting: { day: 'FR', time: '11:00', minutes: 90, every: 1 } }
    ],
    telemetry: { githubLinked: true, localReporterActive: true, centralActive: false, lastHeartbeatAt: Date.now() },
    priorWeeks: []
  });

  assert.equal(res.meetingsBucket.projectHours, 1);
  assert.equal(res.meetingsBucket.supervisionHours, 1);
  assert.equal(res.meetingsBucket.labSeriesHours, 1.5);
  assert.equal(res.meetingsBucket.totalHours, 3.5);
  assert.equal(res.totalObservedHours, 3.5);
  assert.equal(res.fullTimePct, 9); // 3.5 / 40 = 8.75% -> 9%
  assert.equal(res.projects[0].observedHours, 1);
});
