'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const LD = require('../functions/live-deck');
const { createLiveSlides } = require('../functions/live-slides');

class FakeHttpsError extends Error {
  constructor(code, message){ super(message); this.code = code; }
}

function makeFakeDb(){
  const store = new Map();
  function makeDocRef(pathStr){
    return {
      id: pathStr.split('/').pop(),
      path: pathStr,
      async get(){ const d = store.get(pathStr); return { exists: d !== undefined, id: pathStr.split('/').pop(), data: () => d }; },
      async set(val){ store.set(pathStr, JSON.parse(JSON.stringify(val))); },
      collection(sub){ return makeColRef(pathStr + '/' + sub); }
    };
  }
  function makeColRef(prefix){
    return {
      doc(id){ return makeDocRef(prefix + '/' + id); },
      select(){ return this; },
      async get(){
        const docs = [];
        for (const [k, v] of store.entries()) {
          if (!k.startsWith(prefix + '/')) continue;
          const rest = k.slice(prefix.length + 1);
          if (!rest.includes('/')) docs.push({ id: rest, data: () => v });
        }
        return { docs, size: docs.length, empty: docs.length === 0 };
      }
    };
  }
  return { collection: (name) => makeColRef(name) };
}

test('activeViewers drops stale heartbeats and places the presenter first', () => {
  const now = 1000000;
  const list = LD.activeViewers([
    { email: 'stale@bold.ai', name: 'Stale', at: now - 60000 },
    { email: 'charlie@bold.ai', name: 'Charlie', at: now - 10000 },
    { email: 'alice@bold.ai', name: 'Alice', at: now - 5000 },
    { email: 'bob@bold.ai', name: 'Bob', at: now - 2000 }
  ], 'bob@bold.ai', now);

  assert.equal(list.length, 3);
  assert.equal(list[0].email, 'bob@bold.ai');
  assert.equal(list[0].isPresenter, true);
  assert.equal(list[1].email, 'alice@bold.ai');
  assert.equal(list[2].email, 'charlie@bold.ai');
});

test('formatCountdown formats remaining and overtime seconds cleanly', () => {
  const now = 1000000;
  assert.equal(LD.formatCountdown(0, now), '05:00');
  assert.equal(LD.formatCountdown(now + 125000, now), '02:05');
  assert.equal(LD.formatCountdown(now - 35000, now), '+00:35');
});

test('buildProjectSlides creates 1 dedicated slide per member, attaches member_notes, and appends custom slides', () => {
  const slides = LD.buildProjectSlides({
    title: 'Sparse Attention',
    weekKey: '2026-W51',
    members: [
      { email: 'alice@bold.ai', name: 'Alice', roles: ['Leader'], committedHours: 15 },
      { email: 'bob@bold.ai', name: 'Bob', roles: ['Contributor'], committedHours: 10 }
    ],
    boardCards: [{ title: 'Benchmark harness', column: 'done', assigneeEmails: ['alice@bold.ai'] }],
    customSlides: [
      { id: 'n1', kind: 'member_note', forEmail: 'bob@bold.ai', title: 'VRAM Plot', body: '![plot](https://x/y.png)', order: 1 },
      { id: 'c1', kind: 'custom_slide', title: 'Paper Timeline', body: 'Deadline in 4 weeks', order: 2 }
    ]
  });

  // Team Overall + Alice + Bob + Custom Slide + Open Work = 5 slides
  assert.equal(slides.length, 5);
  assert.equal(slides[0].kind, 'team_overall');
  assert.equal(slides[1].kind, 'member');
  assert.equal(slides[1].email, 'alice@bold.ai');
  assert.equal(slides[1].cards.length, 1);
  assert.equal(slides[2].kind, 'member');
  assert.equal(slides[2].email, 'bob@bold.ai');
  assert.equal(slides[2].notes.length, 1);
  assert.equal(slides[3].kind, 'custom');
  assert.equal(slides[4].kind, 'attention');
});

test('buildPanSlides builds 5-min pan deck across linked sub-projects', () => {
  const slides = LD.buildPanSlides({
    title: 'Pan Reasoning',
    weekKey: '2026-W51',
    linkedProjects: [
      { pid: 'p1', title: 'Sparse Attention', members: [], boardCards: [], committedHours: 25 },
      { pid: 'p2', title: 'Verifier Eval', members: [], boardCards: [], committedHours: 30 }
    ],
    customSlides: []
  });

  assert.equal(slides.length, 4);
  assert.equal(slides[0].kind, 'pan_overview');
  assert.equal(slides[1].kind, 'pan_project');
  assert.equal(slides[2].kind, 'pan_project');
  assert.equal(slides[3].kind, 'pan_attention');
});

test('upNextMember identifies the member on the very next slide and returns null otherwise', () => {
  const slides = [
    { kind: 'team_overall' },
    { kind: 'member', email: 'alice@bold.ai', name: 'Alice' },
    { kind: 'member', email: 'bob@bold.ai', name: 'Bob' },
    { kind: 'attention' }
  ];
  assert.deepEqual(LD.upNextMember(slides, 0), { email: 'alice@bold.ai', name: 'Alice', slideIndex: 1 });
  assert.deepEqual(LD.upNextMember(slides, 1), { email: 'bob@bold.ai', name: 'Bob', slideIndex: 2 });
  assert.equal(LD.upNextMember(slides, 2), null);
});

test('handleLiveDeckStateWritten delivers a single deduplicated "you are next" notification per member per week', async () => {
  const db = makeFakeDb();
  await db.collection('projectWorkspaces').doc('p1').set({ title: 'Sparse Attn', cardId: 'p1', members: ['alice@bold.ai', 'bob@bold.ai'] });
  const sent = [];
  const ls = createLiveSlides({
    db, HttpsError: FakeHttpsError, isFullWrite: async () => false, requireSeesProject: async () => true,
    deliver: async (emails, n) => { sent.push({ emails, n }); },
    now: () => Date.UTC(2026, 11, 19, 12, 0, 0)
  });

  const stateDoc = {
    active: true, mode: 'project', weekKey: '2026-W51', slideIndex: 1,
    presenter: { email: 'alice@bold.ai', name: 'Alice' },
    upNext: { email: 'bob@bold.ai', name: 'Bob', slideIndex: 2 }
  };
  const r1 = await ls.handleLiveDeckStateWritten('p1', null, stateDoc);
  assert.equal(r1.sent, true);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].emails, ['bob@bold.ai']);
  assert.equal(sent[0].n.feature, 'meeting-up-next');
  assert.match(sent[0].n.href, /&tab=slides&present=1/);

  const r2 = await ls.handleLiveDeckStateWritten('p1', stateDoc, stateDoc);
  assert.equal(r2.sent, false);
  assert.equal(sent.length, 1);
});

test('handleProjectLiveDeck loads pan-project linked sub-projects cleanly', async () => {
  const db = makeFakeDb();
  await db.collection('projects').doc('pan1').set({ title: 'Pan Reasoning', oneLiner: 'All reasoning work' });
  await db.collection('projectWorkspaces').doc('pan1').set({ title: 'Pan Reasoning', cardId: 'pan1', members: ['alice@bold.ai'] });
  await db.collection('panProjects').doc('pan1').set({ links: ['p1'] });
  await db.collection('projects').doc('p1').set({ title: 'Sparse Attn', oneLiner: 'Fast kernels' });
  await db.collection('projectWorkspaces').doc('p1').set({ title: 'Sparse Attn', cardId: 'p1', members: ['alice@bold.ai'] });
  await db.collection('projectWorkspaces').doc('p1').collection('commitments').doc('alice@bold.ai').set({ roles: ['Leader'], hoursPerWeek: 15 });

  const ls = createLiveSlides({
    db, HttpsError: FakeHttpsError, isFullWrite: async () => false, requireSeesProject: async () => true,
    now: () => Date.UTC(2026, 11, 19, 12, 0, 0)
  });
  const res = await ls.handleProjectLiveDeck('alice@bold.ai', { pid: 'pan1' });
  assert.equal(res.isPan, true);
  assert.equal(res.linkedProjects.length, 1);
  assert.equal(res.linkedProjects[0].title, 'Sparse Attn');
  assert.equal(res.linkedProjects[0].committedHours, 15);
});
