// What an agent does for someone, with their approval (functions/agent-actions.js), runs inside run(): whatever it leads
// to in this process (a message on Slack, a notification, what's written) can say so. Pure but for the context itself.
'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const als = new AsyncLocalStorage();

// by: { agent: its id, name: its name, approvedBy: the person's name, at }
const run = (by, fn) => als.run(by, fn);
const current = () => als.getStore() || null;
// What's said of it: "by Sofya, approved by Ann".
const words = (by) => 'by ' + by.name + ', approved by ' + (by.approvedBy || 'its person');
// A text (a notification, a Slack message), marked while an agent's action runs; once.
function marked(text){
  const by = current(), t = String(text || '');
  return !by || !t || t.indexOf(words(by)) >= 0 ? t : t + ' · ' + words(by);
}
// As a field on what's written: byAgent, or nothing.
const field = () => (current() ? { byAgent: current() } : {});

module.exports = { run, current, words, marked, field };
