'use strict';

// This is an additional restriction on agent requests. It never grants a
// capability the caller lacks. Only explicit manager opt-in enables the pilot.
// Unconfigured boards retain the existing access checks.
const modes = ['human_only', 'read_only', 'collaborative'];
const defaults = { board: 'read_only', logging: 'collaborative' };
function valid(value){
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === 2 && modes.includes(value.board) && modes.includes(value.logging);
}
function participation(ws){
  const value = ws?.agentParticipation;
  if (value === undefined) return { ...defaults };
  return valid(value) ? { board: value.board, logging: value.logging } : { board: 'human_only', logging: 'human_only' };
}
function boardAccess(ws){
  const mode = ws?.agentParticipation === undefined ? 'collaborative' : participation(ws).board;
  const read = ws?.work?.on === true && mode !== 'human_only';
  const write = read && mode === 'collaborative';
  const reason = ws?.work?.on !== true ? 'This board is unavailable. Ask a project manager to check the Board tab.'
    : !read ? 'This board is human only. Ask a project manager to review AI agent access in Board settings.'
    : !write ? 'Agents have read-only access. Ask a project manager to select Collaborative in Board settings before making changes.' : '';
  return { mode, read, write, reason };
}
const delegated = (request) => !!(request.auth?.token?.boldAgent || require('./agent-via').current());
const isCardThread = (id, data) => /^cm-card-/.test(id) || data?.from?.kind === 'card';
async function threadAllowed(db, id, data, write = false){
  if (!isCardThread(id, data)) return true;
  const on = /^card\/([\w-]+)\/([\w-]+)$/.exec(data?.from?.on || '');
  if (!on || data.project !== on[1] || id !== 'cm-card-' + on[1] + '-' + on[2]) return false;
  const ws = (await db.doc('projectWorkspaces/' + on[1]).get()).data();
  return boardAccess(ws)[write ? 'write' : 'read'];
}
async function visibleThreads(db, docs){
  const allowed = await Promise.all(docs.map((d) => threadAllowed(db, d.id, d.data())));
  return docs.filter((d, i) => allowed[i]);
}
async function visibleNotifications(db, docs){
  const items = docs.map((d) => d.data());
  const allowed = await Promise.all(items.map(async (n) => {
    const card = /^card:([\w-]+)\//.exec(n.about || '');
    if (card) return boardAccess((await db.doc('projectWorkspaces/' + card[1]).get()).data()).read;
    const thread = /^conversation:(cm-card-[\w-]+)$/.exec(n.about || '');
    if (thread) return threadAllowed(db, thread[1], (await db.doc('conversations/' + thread[1]).get()).data());
    // No reliable project ID on older card alerts.
    return !/tab=work&card=|cm-card-/.test(n.href || '');
  }));
  return items.filter((n, i) => allowed[i]);
}
module.exports = { valid, participation, boardAccess, delegated, threadAllowed, visibleThreads, visibleNotifications };
