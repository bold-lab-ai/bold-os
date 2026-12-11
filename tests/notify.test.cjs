// Notifications for what someone is part of (functions/notify.js): what each says, and to whom.
const test = require('node:test');
const assert = require('node:assert');
const { projectChanges, cardChanges, partOwners, editionChange } = require('../functions/notify.js');
const { pingText } = require('../functions/index.js')._internal;

test('a project: only whose project it is hears who joined or left; nothing else about it', () => {
  const b = { title: 'P', members: ['lead@x', 'a@x', 'b@x'] };
  const a = { title: 'P', members: ['lead@x', 'a@x', 'c@x'], startedAt: 1, startedBy: 'a@x', meeting: { day: 'MO' }, notesId: 'n', updatedBy: 'a@x' };
  assert.deepStrictEqual(projectChanges(b, a, { 'c@x': 'Cara', 'b@x': 'Ben' }, ['lead@x']), [
    { to: ['lead@x'], text: 'Cara joined “P”.', kind: 'project-joined-mine' },
    { to: ['lead@x'], text: 'Ben left “P”.', kind: 'project-left-mine' },
  ]);
  assert.deepStrictEqual(projectChanges(b, a, {}), [], 'nobody leads it: nobody told');
  assert.deepStrictEqual(projectChanges({ title: 'P', members: ['lead@x'] }, { title: 'P', members: ['lead@x'] , notesId: 'n' }, {}, ['lead@x']), [], 'a change: nobody told');
  assert.deepStrictEqual(projectChanges({ members: [] }, { title: 'P', members: ['lead@x'] }, {}, ['lead@x']), [], 'the lead joining: not told of themselves');
});

test('a card: whoever’s put on it, and its people and raiser when it moves; never the mover', () => {
  const b = { title: 'Fix it', column: 'todo', assigneeEmails: ['a@x'], by: { email: 'r@x' } };
  const a = Object.assign({}, b, { column: 'doing', assigneeEmails: ['a@x', 'n@x'], updatedBy: 'a@x' });
  const out = cardChanges(b, a, '#7 ', { 'a@x': 'Ann' });
  assert.deepStrictEqual(out[0], { to: ['n@x'], text: 'Ann put you on #7 “Fix it”.', kind: 'card-assigned' });
  assert.deepStrictEqual(out[1], { to: ['r@x'], text: 'Ann moved #7 “Fix it” to Doing.', kind: 'card-moved' });
  const done = cardChanges(b, Object.assign({}, b, { column: 'done', assigneeEmails: ['a@x', 'z@x'], updatedBy: 'q@x' }), '', {});
  assert.ok(done.find((x) => x.kind === 'card-moved').to.indexOf('r@x') < 0, 'the raiser hears of Done through card-done');
});

test('a part’s comments and proposals go to whoever last changed it, not to themselves', () => {
  const parts = [{ id: 'p1', changedBy: 'w@x' }, { id: 'p2' }];
  assert.deepStrictEqual(partOwners(parts, 'p1', 'c@x'), ['w@x']);
  assert.deepStrictEqual(partOwners(parts, 'p1', 'W@x'), []);
  assert.deepStrictEqual(partOwners(parts, 'p2', 'c@x'), []);
});

test('an edition: released, moved or cancelled', () => {
  assert.strictEqual(editionChange({ title: 'RG', hidden: true }, { title: 'RG', hidden: false, startDate: '2026-11-12' }).kind, 'edition-new');
  assert.strictEqual(editionChange({ title: 'RG', hidden: false, startDate: 'a' }, { title: 'RG', hidden: false, startDate: 'b' }).kind, 'edition-moved');
  assert.strictEqual(editionChange({ title: 'RG', hidden: false }, null).kind, 'edition-cancelled');
  assert.strictEqual(editionChange({ title: 'RG', hidden: true }, null), null);
  assert.strictEqual(editionChange({ title: 'RG', hidden: false, startDate: 'a' }, { title: 'RG', hidden: false, startDate: 'a' }), null);
});

test('the ping says how many, and links to them', () => {
  assert.strictEqual(pingText(1, 'u'), '🔔 You have a new notification on BOLD.OS: <u|open it>. _<u#settings|Change what you get on Slack>_');
  assert.match(pingText(4, 'u'), /4 new notifications/);
});

test('someone signed in with Slack is on the roster under their account’s email', () => {
  const { accountEmailsBySlackId } = require('../functions/index.js')._internal;
  const users = [
    { email: 'Y@x', providerData: [{ providerId: 'oidc.slack', uid: 'U1', email: 'other@x' }, { providerId: 'github.com', uid: '9' }] },
    { email: 'g@x', providerData: [{ providerId: 'google.com', uid: '7' }] },
  ];
  assert.deepStrictEqual(accountEmailsBySlackId(users), { U1: 'y@x' });
});

test('moving someone to another email: values, arrays and map keys, any case', () => {
  const { replaceEmail } = require('../functions/index.js')._internal;
  const r = replaceEmail({ to: 'Old@x', members: ['a@x', 'old@x'], by: { email: 'old@x', name: 'Y' }, seen: { 'old@x': 1 }, n: 3, note: 'old@x said' }, 'old@x', 'new@x');
  assert.strictEqual(r.n, 4);
  assert.deepStrictEqual(r.value, { to: 'new@x', members: ['a@x', 'new@x'], by: { email: 'new@x', name: 'Y' }, seen: { 'new@x': 1 }, n: 3, note: 'old@x said' });
});

const kinds = require('../functions/notify-kinds');
test('what people can turn off: each feature in one kind, each kind with an id of its own', () => {
  const ids = kinds.IDS, features = kinds.KINDS.flatMap((s) => s.items.flatMap((i) => i.features));
  assert.strictEqual(new Set(ids).size, ids.length);
  assert.strictEqual(new Set(features).size, features.length);
});
test('by default, only what needs someone to act, on BOLD.OS and on Slack; a feature in no kind, always', () => {
  for (const where of ['os', 'slack']) {
    for (const f of ['project-invites', 'letters', 'review-asked', 'tags', 'irb-to-do', 'group-requests', 'proposals', 'verifier-session'])
      assert.strictEqual(kinds.wants({}, f, where), true, f);
    for (const f of ['conversation-reply-mine', 'card-moved', 'ask-answered', 'project-decided', 'edition-new', 'venue-calls', 'guide-comments'])
      assert.strictEqual(kinds.wants(undefined, f, where), false, f);
  }
});
test('a kind is chosen in each place by itself', () => {
  const p = { on: { os: { 'conv-mine': true, tags: false }, slack: { cards: true } } };
  assert.strictEqual(kinds.wants(p, 'conversation-reply-mine', 'os'), true);
  assert.strictEqual(kinds.wants(p, 'conversation-reply-mine', 'slack'), false);
  assert.strictEqual(kinds.wants(p, 'tags', 'os'), false);
  assert.strictEqual(kinds.wants(p, 'tags', 'slack'), true);
  assert.strictEqual(kinds.wants(p, 'card-done', 'slack'), true);
});
test('what was unticked before stays quiet on Slack, until ticked again', () => {
  assert.strictEqual(kinds.wants({ off: ['cards'] }, 'card-assigned', 'slack'), false);
  assert.strictEqual(kinds.wants({ off: ['cards'] }, 'card-assigned', 'os'), true);
  assert.strictEqual(kinds.wants({ off: ['cards'], on: { slack: { 'card-assigned': true } } }, 'card-assigned', 'slack'), true);
});
test('every feature a kind names is one something sends', () => {
  const fs = require('node:fs'), path = require('node:path'), dir = path.join(__dirname, '../functions');
  const src = fs.readdirSync(dir).filter((f) => /\.js$/.test(f) && f !== 'notify-kinds.js').map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  const missing = kinds.KINDS.flatMap((x) => x.items.flatMap((i) => i.features)).filter((f) => !src.includes("'" + f + "'") && !['skill-proposal', 'tool-proposal'].includes(f));   // notify.js: kind + '-proposal'
  assert.deepStrictEqual(missing, []);
});
test('Internal Review: what the paper’s people have to do is told apart from its progress', () => {
  const { cardEventsToNotify } = require('../functions/index.js')._internal;
  const base = { status: 'abstract', submittedBy: { email: 'a@x' }, reviewers: {}, jrReviewState: 'in_review', srReviewState: 'in_review' };
  const kindsOf = (patch) => cardEventsToNotify(base, Object.assign({}, base, patch), 'P', 'b', 'c').map((e) => e.kind || '');
  assert.deepStrictEqual(kindsOf({ reviewers: { junior: 'j@x' } }), ['irb-to-do']);
  assert.deepStrictEqual(kindsOf({ jrReviewState: 'changes_requested' }), ['irb-to-do']);
  assert.deepStrictEqual(kindsOf({ jrReviewState: 'approved' }), ['']);
  assert.deepStrictEqual(kindsOf({ status: 'rebuttal' }), ['']);
});
test('a notification as a Slack message: escaped, and linked', () => {
  const { deliverText } = require('../functions/index.js')._internal;
  assert.strictEqual(deliverText({ text: 'A <b> & c', href: 'https://x' }), '🔔 A &lt;b&gt; &amp; c <https://x|Open it>.');
});

test('following a project is asking to hear of it: on by default in the Inbox, and can be turned off', () => {
  const { wants } = require('../functions/notify-kinds');
  assert.ok(wants({}, 'project-followed', 'os'));
  assert.ok(!wants({ on: { os: { 'proj-followed': false } } }, 'project-followed', 'os'));
  assert.ok(!wants({}, 'conversation-new', 'os'), 'other new conversations stay off until ticked');
});
test('agents can set their commitment, and follow and unfollow a project', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../functions/api-actions.js'), 'utf8');
  const list = src.match(/ACTIONS\(\['register', 'update', 'remove', 'join'[^\]]*\]\)/)[0];
  ['set_commitment', 'follow', 'unfollow'].forEach((a) => { assert.ok(list.includes("'" + a + "'"), a); assert.ok(src.includes("case '" + a + "':"), a); });
});
