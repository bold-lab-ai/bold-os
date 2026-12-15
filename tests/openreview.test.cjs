const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');
const api = require('../functions/openreview');
const id = 'Venue.cc/2027/Conference/-/Submission';
const field = (order, type, more) => ({ order, value: { param: { type, ...more } } });
const invitation = { id, expdate: 1, edit: { note: { content: {
  abstract: field(3, 'string', { maxLength: 4 }),
  authors: field(2, 'author{}'),
  title: field(1, 'string', { regex: '^.{1,250}$' }),
  pdf: field(4, 'file', { optional: true, extensions: ['pdf'], maxSize: 50 }),
  consent: { ...field(5, 'boolean', { enum: [{ value: true, description: 'Agree' }] }), description: '<img>' },
  venue: field(6, 'string', { hidden: true }),
  fixed: field(7, 'string', { const: 'always' })
} } } };

function lookup(fetchImpl, allowed = true){
  return api({ fetchImpl, HttpsError: class extends Error { constructor(code){ super(code); } },
    signedInEmail: r => r.user, access: { requireAccess: async (...args) => {
      assert.deepEqual(args, ['author', 'ml-cycle', 'view']);
      if (!allowed) throw Error('denied');
    } } });
}
const request = { user: 'author', data: { invitationId: id, title: 'Private', authors: ['Private'] } };
test('only the exact public ID goes to OpenReview, and expired forms keep their actual field definitions', async () => {
  const result = await lookup(async (url, opts) => {
    assert.equal(url, 'https://api2.openreview.net/invitations?expired=true&id=' + encodeURIComponent(id));
    assert.deepEqual(Object.keys(opts).sort(), ['redirect', 'signal']);
    assert.equal(opts.redirect, 'error');
    return { ok: true, json: async () => ({ invitations: [{ id: 'Other' }, invitation] }) };
  })(request);
  assert.deepEqual(result.fields.map(f => f.key), ['title', 'authors', 'abstract', 'pdf', 'consent']);
  assert.equal(result.fields[0].maxLength, 250);
  assert.equal(result.fields[2].maxLength, 4);
  assert.equal(result.fields[3].required, false);
  assert.equal(result.fields[4].required, true);
  assert.equal(result.expires, 1);
});

test('access and ID checks precede any external request, and there is no invented fallback schema', async () => {
  let count = 0;
  const fail = async () => { count++; };
  await assert.rejects(lookup(fail, false)(request), /denied/);
  for (const bad of ['https://other.invalid/', id + '?extra', 'someone@example.test', '']) {
    await assert.rejects(lookup(fail)({ user: 'author', data: { invitationId: bad } }), /invalid-argument/);
  }
  assert.equal(count, 0);
  for (const res of [{ status: 404 }, { ok: true, json: async () => ({ invitations: [{ id }] }) }])
    await assert.rejects(lookup(async () => res)(request), /not-found/);
  await assert.rejects(lookup(async () => ({ status: 503 }))(request), /unavailable/);
});

function browser(){
  const { document, window } = parseHTML('<html><body></body></html>');
  const esc = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const BOLD = { escapeHtml: esc, copyBoxHtml: t => '<code>' + esc(t) + '</code>' };
  const make = document.createElement.bind(document);
  document.createElement = name => {
    const node = make(name);
    if (name === 'dialog') node.showModal = () => { node.open = true; };
    return node;
  };
  for (const file of ['audit-board/openreview', 'join-common'])
    vm.runInNewContext(fs.readFileSync('src/assets/js/' + file + '.js', 'utf8'), { document, window, BOLD, URL });
  return { document, BOLD, ui: window.BoldOpenReview, join: window.BoldJoin };
}
test('only OpenReview venue URLs or an exact override select an invitation', () => {
  const { ui } = browser();
  assert.equal(ui.invitation({ submissionSystem: 'https://openreview.net/group?id=Venue.cc/2027/Conference' }), id);
  assert.equal(ui.invitation({ submissionSystem: 'https://openreview.net/invitation?id=' + encodeURIComponent(id) }), id);
  assert.equal(ui.invitation({ openReviewInvitation: 'Venue/-/Full_Paper' }), 'Venue/-/Full_Paper');
  assert.equal(ui.invitation({ submissionSystem: 'https://example.test/group?id=Venue' }), '');
  assert.equal(ui.invitation({ submissionSystem: 'https://openreview.net/forum?id=paper' }), '');
});
test('profile edits validate and clear the ID without changing the outside join form', () => {
  const { join, document } = browser();
  const opts = { roles: [], pillars: [] };
  assert.doesNotMatch(join.fieldsHtml({}, opts, { withIdentity: true }), /jn-openreview/);
  document.body.innerHTML = join.rowHtml('openReviewId', {}, opts);
  const input = document.querySelector('.jn-openreview');
  input.value = 'email@example.test';
  const read = () => join.readRow('openReviewId', document, {});
  assert.match(read().problem, /profile ID/);
  input.value = '~Name1';
  assert.equal(read().d.openReviewId, '~Name1');
  input.value = '';
  assert.equal(read().d.openReviewId, '');
  assert.equal(read().problem, '');
});
test('local preview, cancellation, retry, ordered profiles, length warning and manual consent', async () => {
  const { document, BOLD, ui } = browser();
  const calls = [];
  let yes = false;
  BOLD.confirmAction = async o => { assert.equal(o.always, true); return yes; };
  BOLD.getApp = () => ({ functions: () => ({ httpsCallable: name => async arg => {
    calls.push([name, JSON.stringify(arg)]);
    if (calls.length === 1) throw Error('offline');
    return { data: api.schema(invitation) };
  } }) });
  const db = { collection: () => ({ doc: key => ({ get: async () => ({ data: () => key === 'first' ? { openReviewId: '~First1' } : {} }) }) }) };
  ui.open(db, { title: '<script>', abstractText: '12345', authors: [{ name: 'A', email: 'FIRST' }, { name: 'B', email: 'second' }],
    tldr: 'Summary', keywords: ['red', 'green'] }, id);
  await new Promise(resolve => setImmediate(resolve));
  const check = document.querySelector('[data-check]');
  const fields = document.querySelector('[data-fields]');
  assert.match(fields.textContent, /red, green/);
  assert.match(fields.textContent, /Summary/);
  await check.onclick();
  assert.equal(calls.length, 0);
  yes = true;
  await check.onclick();
  assert.equal(check.disabled, false);
  assert.match(fields.textContent, /Summary/);
  await check.onclick();
  assert.deepEqual(calls, Array(2).fill(['openReviewFields', JSON.stringify({ invitationId: id })]));
  assert.match(document.body.textContent, /expired/);
  assert.match(fields.textContent, /~First1.*BMissing ID/);
  assert.match(fields.textContent, /1 over the limit/);
  assert.match(fields.textContent, /Upload on OpenReview/);
  assert.match(fields.textContent, /Answer on OpenReview/);
  assert.doesNotMatch(fields.textContent, /Summary|second/);
  assert.equal(document.querySelector('input, img, script'), null);
});
test('Sofya requests approval before looking up an invitation and forwards only the ID', async () => {
  const A = require('../functions/agent-actions');
  const tools = require('../functions/api-actions')({ act: async (who, name, data) => {
    assert.equal(name, 'openReviewFields');
    assert.deepEqual(data, { invitationId: id });
    return api.schema(invitation);
  } });
  const tool = tools.WRITE.find(t => t.name === 'openreview_fields');
  assert.ok(A.acts(tool, {}));
  assert.match(A.warnOf(tool, {}), /invitation ID/);
  const response = await tool.run({}, { invitation_id: id, title: 'Private' });
  assert.equal(response.fields.length, 5);
  assert.doesNotMatch(JSON.stringify(response), /<img>/);
});
