// Filling the group channels set on Settings › Slack (functions/index.js inviteToGroupChannel,
// onGroupChannels): who is in a channel already isn't invited again, a busy Slack is waited for,
// and a channel that fails doesn't have the others filled again. Run: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '../functions/index.js'), 'utf8');
const cut = (from, to) => { const i = src.indexOf(from), j = src.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return src.slice(i, j); };
const code = [
  cut('async function slackPatient(', '// Carries it out, in batches'),
  cut('async function inviteToProjectChannel(', 'exports.joinProjectChannel'),
  cut('const GROUPS = [', '// Pure: the visible channel most like'),
  cut('exports.onGroupChannels = ', '// ---------- A PI’s or admin’s test account'.replace(/’/g, "'")),
].join('\n');

// A lab of staff members, its channels (name → Slack ids in it), and a Slack that answers.
function lab({ staff, channels, groups, done, busy = 0 }){
  const calls = [], docs = { groupsInvited: done, groups };
  const people = staff.map((n) => ({ email: n + '@x.org', slackId: 'U' + n, name: n }));
  const snap = (list) => ({ docs: list.map((d) => ({ id: d.email, data: () => d })) });
  const db = { collection: (c) => ({
    get: async () => snap(c === 'members' ? people.map((p) => ({ email: p.email, category: 'staff', role: 'PI' })) : people),
    where: (f, op, v) => ({ get: async () => snap(people.filter((p) => p[f] === v)) }),
    doc: (id) => ({ get: async () => ({ data: () => docs[id] }), set: async (v) => { docs[id] = v; } }),
  }) };
  const slackFetch = async (token, method, body) => {
    calls.push(method + ' ' + body.channel + ' ' + (body.users || ''));
    if (busy-- > 0) return { ok: false, error: 'ratelimited' };
    channels[body.channel].push(body.users);
    return { ok: true };
  };
  const deps = { db, slackFetch, exports: {}, SLACK_BOT_TOKEN: { value: () => 't' }, logger: { warn(){} },
    onDocumentWritten: (o, f) => f, HttpsError: class extends Error { constructor(c, m){ super(m); } },
    slackChannelId: async (t, n) => (channels[n] ? n : null), slackAuthInfo: async () => ({ bot: 'BOLD OS' }), slackChannelUrl: async () => '',
    groupChannelMemberIds: async (t, id) => channels[id].slice(), slackIdForEmail: async (e) => (people.find((p) => p.email === e) || {}).slackId,
    slackPersonProblem: () => '', slackChannelError: (c) => new Error('Slack said no (' + c + ').'), setTimeout: (f) => f(), channelNamesCache: null };
  const names = Object.keys(deps);
  const run = new Function(...names, code + '\nreturn exports.onGroupChannels;')(...names.map((n) => deps[n]));
  const save = async (before, after) => {
    const ref = { update: async (v) => { docs.groups = Object.assign({}, after, v); } };
    await run({ data: { before: { exists: !!before, data: () => before }, after: { exists: true, data: () => after, ref } } });
  };
  return { calls, docs, save };
}
const set = { channels: { staff: 'a, hidden, b' }, updatedAt: 2 };

test('only who isn’t in the channel is invited', async () => {
  const l = lab({ staff: ['ada', 'bob'], channels: { a: ['Uada'], b: ['Uada', 'Ubob'] }, groups: set });
  await l.save(null, { channels: { staff: 'a, b' }, updatedAt: 2 });
  assert.deepStrictEqual(l.calls, ['conversations.invite a Ubob']);
  assert.strictEqual(l.docs.groupsInvited.channels.staff, 'a, b');
});

test('a busy Slack is waited for, not reported', async () => {
  const l = lab({ staff: ['ada'], channels: { a: [] }, busy: 2 });
  await l.save(null, { channels: { staff: 'a' }, updatedAt: 2 });
  assert.strictEqual(l.calls.length, 3);
  assert.deepStrictEqual(l.docs.groups.channelErrors, {});
});

test('a channel that fails is the only one left to do, and says so', async () => {
  const l = lab({ staff: ['ada'], channels: { a: [], b: [] } });
  await l.save(null, set);
  assert.strictEqual(l.docs.groupsInvited.channels.staff, 'a, b');
  assert.match(l.docs.groups.channelErrors.staff, /can’t see #hidden — invite @BOLD OS/);
  const n = l.calls.length;
  await l.save(l.docs.groups, Object.assign({}, set, { updatedAt: 3 }));   // saved again: only #hidden is tried
  assert.strictEqual(l.calls.length, n);
  assert.match(l.docs.groups.channelErrors.staff, /#hidden/);
});

test('writing the errors doesn’t fill the channels again', async () => {
  const l = lab({ staff: ['ada'], channels: { a: [] } });
  await l.save(set, Object.assign({}, set, { channelErrors: { staff: 'x' } }));
  assert.strictEqual(l.calls.length, 0);
  assert.strictEqual(l.docs.groupsInvited, undefined);
});
