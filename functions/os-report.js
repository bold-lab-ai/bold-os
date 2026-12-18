// Telling BOLD.OS what's wrong with it, or what it should do (the home page's first two starters, 2026-11-24): a
// talk with Sofya (homeLetter 'ask' with an intent), then a card for BOLD OS's own board, as Slack's /bug and
// /feature-request make (functions/index.js SLASH_CARDS), which the person checks and adds themselves (index.js).
// Pure.
'use strict';
const { render } = require('./prompt-list');
const { seed } = require('./prompts');

// BOLD OS's project (its board: projectWorkspaces/{BOARD}/work).
const BOARD = 'card-1793045860037-ols029';
const INTENTS = {
  bug: { prefix: 'Bug: ', kind: 'code',
    sections: ['Where', 'What happened', 'What I expected', 'Steps to reproduce', 'Device and browser'] },
  feature: { prefix: 'Feature request: ', kind: 'request',
    sections: ['What I want to do', 'Why it matters', 'What I do today', 'Where I’d expect it', 'Who else it helps'] }
};
function intentOf(x){ return Object.prototype.hasOwnProperty.call(INTENTS, x) ? x : ''; }

// Added to the talking-to-bold prompt while they're reporting (Agents › Prompts, sofya-report: `text`).
function guidance(intent, text){
  return intentOf(intent) ? '\n\n' + render(text || seed('sofya-report'), { bug: intent === 'bug' }) : '';
}

// The card's draft, from the conversation: asked of Sofya as JSON (sofya-report-card: `text`).
function cardPrompt(intent, text){
  return render(text || seed('sofya-report-card'), { bug: intent === 'bug',
    answer_shape: '{"title": "", "severity": "", "sections": {' + INTENTS[intentOf(intent)].sections.map((s) => JSON.stringify(s) + ': ""').join(', ') + '}}' });
}
const SEVERITY = { blocks: 'blocks me', annoying: 'annoying', cosmetic: 'cosmetic' };
// Pure: Sofya's answer → { title, notes, kind } for the card, or throws.
function cardOf(v, intent){
  const i = INTENTS[intentOf(intent)];
  if (!i) throw new Error('Report a bug or ask for a feature.');
  v = v && typeof v === 'object' ? v : {};
  const t = String(v.title || '').replace(/^\s*(bug|feature request)\s*(\([^)]*\))?\s*:\s*/i, '').trim().slice(0, 150);
  if (!t) throw new Error('Sofya couldn’t draft it.');
  const sev = intent === 'bug' && SEVERITY[v.severity] ? v.severity : '';
  const s = v.sections && typeof v.sections === 'object' ? v.sections : {};
  const out = [];
  if (sev) out.push('**Severity:** ' + SEVERITY[sev].charAt(0).toUpperCase() + SEVERITY[sev].slice(1));
  i.sections.forEach((k) => { const x = String(s[k] || '').trim(); if (x) out.push('### ' + k + '\n' + x.slice(0, 4000)); });
  const title = sev ? 'Bug (' + SEVERITY[sev] + '): ' + t : i.prefix + t;
  return { title: title.slice(0, 200), notes: out.join('\n\n').slice(0, 20000), kind: i.kind };
}

module.exports = { BOARD, INTENTS, intentOf, guidance, cardPrompt, cardOf };
