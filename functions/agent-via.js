// What an AI agent does for someone runs inside run(): whatever it leads to says it's AI, on the pages and in every message.
// Two kinds of mark: own(who), a person's own agent, acting with their token (functions/api.js); and one of BOLD's
// (Sofya), each action approved by its person (functions/agent-actions.js).
// - What's written carries it: byAgent on what an agent made, agentEdit on what it changed (the server's own writes:
//   field(), edited(); writes as the person, under the rules: on()).
// - What's sent at once (Slack, a notification) is marked as it's sent: marked().
// - What's sent later, by a trigger: triggers() runs each inside the mark of the write it answers.
// assets/js/agents.js markHtml shows it.
'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const als = new AsyncLocalStorage();

// by: { agent: its id ('own': the person's), name: its name, approvedBy: the person's name ('' for their own), at }
const run = (by, fn) => als.run(by, fn);
const current = () => als.getStore() || null;
const own = (who, at) => ({ agent: 'own', name: (String(who.name || '').trim() || 'Someone') + '’s agent', approvedBy: '', at: at || Date.now() });
// What's said of it: "by Ann’s agent (AI)", "by Sofya (AI), approved by Ann".
const words = (by) => 'by ' + by.name + ' (AI)' + (by.agent === 'own' ? '' : ', approved by ' + (by.approvedBy || 'its person'));
// A text (a notification, a Slack message), marked while an agent's action runs; once.
function marked(text){
  const by = current(), t = String(text || '');
  return !by || !t || t.indexOf(words(by)) >= 0 ? t : t + ' · ' + words(by);
}
// As fields on what's written: what it made, what it changed; or nothing.
const field = () => (current() ? { byAgent: current() } : {});
const edited = () => (current() ? { agentEdit: current() } : {});
// Those for a write of `data` as the person at `path`, where the rules take them (firebase/firestore.rules). A change's
// `at` is the change's own (updatedAt, editedAt), so the pages know it's still the last one.
const PATHS = /^((handbook|guides)\/[^/]+\/comments|projectWorkspaces\/[^/]+\/(work|presentations)|introOffers|members|projects|boards\/[^/]+\/cards|events|skills)(\/[^/]+)?$/;
const on = (path, op, data) => (!current() || !PATHS.test(path) ? {} : op === 'create' ? field()
  : { agentEdit: Object.assign({}, current(), { at: (data && (data.updatedAt || data.editedAt || data.resolvedAt)) || Date.now() }) });
// Who wrote it, in a message written later (a digest): "Ann (AI)".
const nameOf = (name, d) => (d && d.byAgent ? (name || 'Someone') + ' (AI)' : name);
// Who decided or resolved it, as it's kept with it.
const actor = (name) => nameOf(name, field());

// The mark of the write that made `after` of `before`, or null: one that was there already is an earlier write's, and
// one well before `time` came with what was copied (a comment thread made a conversation).
const RECENT = 10 * 60000;
function markOf(before, after, time){
  const fresh = (k) => { const a = (after || {})[k], b = (before || {})[k]; return a && a.name && !(b && b.at === a.at) && !(time && time - a.at > RECENT) ? a : null; };
  return fresh('agentEdit') || fresh('byAgent');
}
// Firestore's trigger makers, each handler run inside the mark of the write it answers.
function triggers(makers){
  const data = (s) => (s && s.exists !== false && typeof s.data === 'function' ? s.data() : null);
  const out = {};
  Object.keys(makers).forEach((k) => {
    out[k] = (opts, fn) => makers[k](opts, (event) => {
      const d = event && event.data, time = Date.parse((event && event.time) || '') || 0;
      const by = !d ? null : d.after ? markOf(data(d.before), data(d.after), time) : markOf(null, data(d), time);
      return by ? run(by, () => fn(event)) : fn(event);
    });
  });
  return out;
}

module.exports = { run, current, own, words, marked, field, edited, on, nameOf, actor, markOf, triggers };
