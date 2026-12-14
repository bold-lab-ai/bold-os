// The Projects page's "Join the project" button must not be offered on a project the viewer
// already joined. Two halves: getAllProjects marks those projects `joined` (markJoined), and
// the page turns `joined` into a greyed-out "Joined" (BoldProjectJoin.joinState).
// Run: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { markJoined, projectTitlesOnly, projectVia, leavingBlock, withoutAuthor } = require('../functions/index.js')._internal;

function clientJoinState(){
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/assets/js/project-join.js'), 'utf8'), ctx);
  return (p) => ({ ...ctx.BoldProjectJoin.joinState(p) });   // a plain object of this realm
}

const list = () => ({
  ongoing: [{ pid: 'a', title: 'Joined, ongoing' }, { pid: 'b', title: 'Not joined' }],
  submission: [],
  completed: [{ pid: 'c', title: 'Joined, completed' }],
  planned: [{ pid: 'd', title: 'Not joined, planned' }],
});

test('getAllProjects marks every project the caller joined, in every group', () => {
  const out = markJoined(list(), { a: true, c: true });
  assert.strictEqual(out.ongoing[0].joined, true);
  assert.strictEqual(out.completed[0].joined, true);
  assert.ok(!out.ongoing[1].joined);
  assert.ok(!out.planned[0].joined);
  assert.strictEqual(out.v, 5, 'v 5 makes the page refetch a list cached before `via` existed');
});

test('a viewer who sees titles only still gets their own projects in full, marked joined', () => {
  const out = markJoined(projectTitlesOnly(list(), { a: true }), { a: true });
  assert.strictEqual(out.ongoing[0].joined, true);
  assert.ok(!out.ongoing[0].titleOnly);
  assert.ok(out.ongoing[1].titleOnly && !out.ongoing[1].joined);
});

test('the page offers to join only a project the viewer is not on', () => {
  const joinState = clientJoinState();
  const marked = markJoined(list(), { a: true });
  assert.deepStrictEqual(joinState(marked.ongoing[0]), { label: 'Joined', disabled: true, title: 'You’re on this project' });
  assert.deepStrictEqual(joinState(marked.ongoing[1]), { label: 'Join the project', disabled: false, title: '' });
});

test('the page refetches a cached list from before `joined` (no v 2)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/assets/js/pages/projects.js'), 'utf8');
  assert.match(src, /function hasAuthors\(d\)\{\s*return d\.v >= 5 &&/);
});

test('PAN-BOLD talks to the owner instead of asking to join (2026-11-03)', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/assets/js/project-join.js'), 'utf8');
  const ctx = {}; require('node:vm').runInNewContext(src, ctx);
  const st = ctx.BoldProjectJoin.joinState({ talk: { name: 'Ann Lead', slackId: 'U1' } });
  assert.strictEqual(st.label, 'Talk to the lead');
  assert.strictEqual(st.talk.slackId, 'U1');
  assert.strictEqual(ctx.BoldProjectJoin.joinState({ talk: { name: 'Ann' }, joined: true }).label, 'Joined', 'on it already');
});

test('getAllProjects says how the caller is on each project: only its submitter and its paper\'s authors past registration stay', () => {
  const memberOf = { a: { joined: ['me@x.org'] }, b: { joined: ['Me@x.org'] }, c: { joined: [] }, d: { joined: ['me@x.org'] }, f: { joined: [] } };
  const cards = [
    { id: 'a', data: {} },
    { id: 'card-b', data: { projectId: 'b', status: 'register', authorEmails: ['someone@x.org', 'ME@x.org'] } },
    { id: 'c', data: { submittedBy: { email: 'me@x.org' } } },
    { id: 'card-d2', data: { projectId: 'd', status: 'pitch', submittedBy: { email: 'other@x.org' }, authorEmails: ['me@x.org'] } },
    { id: 'e', data: { submittedBy: { email: 'me@x.org' } } },   // not on it by members: left out
    { id: 'f', data: { status: 'register', authorEmails: ['me@x.org'] } },
    { id: 'card-f2', data: { projectId: 'f', status: 'paper', authorEmails: ['me@x.org'] } },
  ];
  assert.deepStrictEqual({ ...projectVia('me@x.org', memberOf, cards) }, { a: 'joined', b: 'author', c: 'submitter', d: 'author', f: 'paper' });
  assert.deepStrictEqual({ ...projectVia('me@x.org', { p: { joined: [] } }, []) }, { p: 'other' }, 'a linked pan-project');
});

test('leaving: an author leaves, off its authors; its submitter and its paper\'s authors past registration stay', () => {
  assert.strictEqual(leavingBlock('me@x.org', [{ data: { status: 'register', authorEmails: ['me@x.org'] } }]), null);
  assert.deepStrictEqual({ ...leavingBlock('me@x.org', [{ boardId: null, data: { submittedBy: { email: 'ME@x.org' } } }]) }, { why: 'submitter', boardId: null });
  assert.deepStrictEqual({ ...leavingBlock('me@x.org', [{ data: { status: 'register' } }, { boardId: 'icml', data: { status: 'rebuttal', authorEmails: ['me@x.org'] } }]) }, { why: 'paper', boardId: 'icml' });
  const out = withoutAuthor({ authors: [{ name: 'Me', email: 'Me@x.org' }, { name: 'You', email: 'you@x.org' }], authorEmails: ['me@x.org', 'you@x.org'] }, 'me@x.org');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(out)), { authors: [{ name: 'You', email: 'you@x.org' }], authorEmails: ['you@x.org'] });
});

test('the Projects page offers to leave a project the viewer joined or is an author of, and greys it out for its submitter', () => {
  const joinState = clientJoinState();
  const marked = markJoined(list(), { a: 'joined', b: 'author', c: 'submitter', d: true });
  assert.deepStrictEqual(joinState(marked.ongoing[0]), { label: 'Leave the project', disabled: false, title: '', leave: true });
  assert.strictEqual(joinState(marked.ongoing[1]).disabled, false, 'an author leaves');
  assert.strictEqual(joinState(marked.ongoing[1]).author, true);
  assert.strictEqual(joinState(marked.completed[0]).disabled, true);
  assert.match(joinState(marked.completed[0]).title, /registered/);
  assert.strictEqual(joinState({ joined: true, via: 'paper' }).disabled, true);
  assert.deepStrictEqual(joinState(marked.planned[0]), { label: 'Joined', disabled: true, title: 'You’re on this project' }, 'no `via`: on it some other way');
});

test('a failed leave says why, and what to do', () => {
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/assets/js/project-join.js'), 'utf8'), ctx);
  const say = (e) => ctx.BoldProjectJoin.leaveError(e, 'P');
  assert.strictEqual(say({ code: 'functions/failed-precondition', message: 'You registered “P”, so you stay on it.' }), 'Couldn’t leave “P”: you registered “P”, so you stay on it.');
  assert.match(say({ code: 'functions/internal', message: 'internal' }), /^Couldn’t leave “P”: something went wrong on BOLD\.OS’s side\. .*\/bug/);
  assert.match(say({ code: 'functions/deadline-exceeded', message: 'deadline-exceeded' }), /didn’t answer in time/);
  assert.strictEqual(say({ code: 'functions/internal', message: 'You left “P”, but…', details: { left: true } }), 'You left “P”, but…');
  const c = ctx.BoldProjectJoin.leaveConfirm('P', true, false);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(c.effects)), ['Take you off its authors', 'Remove your access to its private workspace, shared Google Drive files, slides and notes']);
});
