'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { participation, boardAccess, threadAllowed, valid } = require('../functions/agent-participation');
const defaults = { board: 'read_only', logging: 'collaborative' };

function setup(){
  const ws = { work: { on: true }, members: ['member@example.invalid'], agentParticipation: { ...defaults } };
  const who = { email: ws.members[0], write: true, prefix: 'test' };
  const calls = [];
  const doc = (id, data) => ({ id, ref: { path: id }, data: () => data, exists: true });
  const work = {
    get: async () => { calls.push('read'); return { docs: [doc('task', { title: 'Synthetic' })] }; },
    doc: () => ({ get: async () => doc('task', { title: 'Synthetic', column: 'todo' }) }),
  };
  const workspace = { get: async () => doc('project', ws), collection: () => work };
  const db = {
    collectionGroup: () => ({ get: async () => ({ docs: [] }) }),
    collection: (name) => ({
      add: async () => {},
      get: async () => ({ docs: name === 'projects' ? [doc('project', { title: 'Project' })] : [] }),
      doc: () => workspace,
    }),
  };
  const api = require('../functions/api')({
    db, onCall: (...args) => args.at(-1), onRequest: (o, fn) => fn,
    logger: { error: assert.fail }, SITE_URL: 'https://example.invalid/',
    access: { can: async () => false }, SIGN_IN_PROVIDER: 'oidc.slack',
    callables: () => ({
      projectWork: { run: async () => { calls.push('list'); return {}; } },
      commentConversation: { run: async () => { calls.push('comment'); return {}; } },
    }),
    admin: { auth: () => ({
      getUserByEmail: async () => ({ uid: 'demo' }),
      createCustomToken: async (uid, claims) => { assert.equal(claims.boldAgent, true); return 'fixture'; },
    }) },
    fetchImpl: async (url, options) => {
      if (url.includes('identitytoolkit')) return { ok: true, json: async () => ({ idToken: 'fixture' }) };
      calls.push(options.method);
      return { ok: true, json: async () => ({ name: 'projectWorkspaces/project/work/task' }) };
    },
  });
  const tool = api._internal.TOOLS.find((x) => x.name === 'work');
  const args = action => ({ project_id: 'project', action, title: 'Synthetic', card_id: 'task', column: 'doing', text: 'Synthetic' });
  const mcp = async action => (await api._internal.mcp(who, { id: 1, jsonrpc: '2.0', method: 'tools/call',
    params: { name: 'work', arguments: args(action) } })).result;
  return { ws, who, calls, mcp, tool, args, api };
}

test('pilot defaults are independent, legacy boards keep their existing permissions', () => {
  const ws = { work: { on: true } };
  assert.deepEqual(participation(ws), defaults);
  assert.equal(boardAccess(ws).write, true);
  for (const bad of [null, {}, { ...defaults, logging: 'admin' }, { ...defaults, extra: true }]){
    assert.equal(valid(bad), false);
    assert.equal(boardAccess({ ...ws, agentParticipation: bad }).read, false);
  }
});

test('direct and MCP work paths enforce current policy on every operation, including previously approved calls', async () => {
  const { ws, who, calls, mcp, tool, args } = setup();
  const writes = ['add', 'update', 'move', 'remove', 'comment', 'to_conversation'];
  const list = await mcp('list');
  assert.equal(JSON.parse(list.content[0].text).agent_access.write, false);
  assert.deepEqual(calls, ['list', 'read']);
  calls.length = 0;
  for (const action of writes){
    await assert.rejects(tool.run(who, args(action)), { status: 403, message: /Board settings/ });
    assert.equal((await mcp(action)).isError, true);
  }
  ws.agentParticipation.board = 'human_only';
  for (const action of ['comments', 'list', ...writes]){
    assert.match((await mcp(action)).content[0].text, /human only/);
  }
  assert.deepEqual(calls, []);
  ws.agentParticipation = { board: 'collaborative', logging: 'human_only' };
  for (const action of writes) assert.equal((await mcp(action)).isError, undefined);
  assert.deepEqual(calls, ['POST', 'PATCH', 'PATCH', 'DELETE', 'comment', 'comment']);
  const edit = args('update');
  await tool.check(who, edit);
  ws.agentParticipation.board = 'read_only';
  await assert.rejects(tool.run(who, edit), { status: 403 });
  assert.equal(calls.length, 6);
});

test('neither owner access nor project and thread isolation can be bypassed', async () => {
  const { ws, who, tool, args } = setup();
  ws.members = [];
  await assert.rejects(tool.run(who, args('list')), { status: 403 });
  await assert.rejects(tool.run(who, { ...args('update'), card_id: '../x' }), { status: 400 });
  const db = { doc: () => ({ get: async () => ({ data: () => ws }) }) };
  const thread = { from: { kind: 'card', on: 'card/project/task' }, project: 'project' };
  assert.equal(await threadAllowed(db, 'cm-card-project-task', thread), true);
  assert.equal(await threadAllowed(db, 'cm-card-project-task', thread, true), false);
  ws.agentParticipation.board = 'human_only';
  assert.equal(await threadAllowed(db, 'cm-card-project-task', thread), false);
  assert.equal(await threadAllowed(db, 'cm-card-other-task', thread), false);
  assert.equal(await threadAllowed(db, 'ordinary', {}), true);
});

test('manager settings default to read-only board and collaborative logging, and require explicit confirmation', async () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const env = { document: { createElement: () => ({ addEventListener(){} }) }, BOLD: { escapeHtml: String, confirmAction: async () => false }, window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/assets/js/pages/project-work.js'), 'utf8'), env);
  const { policyFields, wirePolicy } = env.ProjectWork;
  assert.equal(policyFields(undefined, true), '');
  env.window.BOLD_PREVIEW = { db: 'pr-201' };
  const html = policyFields(undefined, true);
  assert.match(html, /value="read_only" selected/);
  assert.match(html, /value="collaborative" selected/);
  assert.match(policyFields(defaults, false), /fieldset[^>]* disabled/);
  let click, sent = null;
  const fields = { dataset: { configured: 'false' }, querySelector: key => key.includes('data-wk')
    ? { addEventListener: (_, fn) => { click = fn; } }
    : { value: key.includes('board') ? defaults.board : defaults.logging } };
  wirePolicy(fields, async data => { sent = data; }, () => {}, assert.fail);
  await click();
  assert.equal(sent, null);
  env.BOLD.confirmAction = async opts => opts.always;
  await click();
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), { action: 'agentParticipation', policy: defaults, previous: defaults, configured: false });
});
