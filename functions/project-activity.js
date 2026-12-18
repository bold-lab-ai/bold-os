// A project's Activity (2026-12-18): what changed on it, one line each, kept in projectWorkspaces/{pid}/activity
// by onProjectActivity, onVenueCardActivity and onWorkspaceActivity (functions/index.js), shown on its page's
// Activity tab (pages/project-activity.js). Pure: what a change to a card or a workspace says.
'use strict';

// A card's fields people change, and how each is said. Anything else (timestamps, caches) isn't activity.
const CARD_FIELDS = [
  ['title', 'the title'], ['oneLiner', 'the one-liner'], ['pitch', 'the pitch'], ['abstractText', 'the abstract'],
  ['authors', 'the authors'], ['level', 'what it is'], ['parents', 'what it’s part of'], ['problems', 'the problems it explores'],
  ['connection', 'how it connects'], ['slackChannel', 'the Slack channel'], ['overleafLink', 'the Overleaf link'],
  ['arxivLink', 'the arXiv link'], ['pitchLink', 'the pitch deck'], ['talkDeck', 'the talk deck'], ['compute', 'the compute'],
  ['fundingSources', 'the acknowledgments'], ['status', 'its stage'], ['outcome', 'its outcome']
];
const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
const lower = (e) => String(e || '').trim().toLowerCase();

function list(items){
  return items.length <= 1 ? items.join('') : items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}

// A card written: { by: '', text, agent } or null (who wrote it is the trigger's). Its registration, its proposal's
// decision and its removal are left out: the page shows those from the card itself.
function cardChange(before, after){
  if (!before || !after) return null;
  const changed = CARD_FIELDS.filter((f) => !same(before[f[0]], after[f[0]])).map((f) => f[1]);
  if (!changed.length) return null;
  return { by: '', text: 'Changed ' + list(changed), agent: !!after.agentEdit && !same(before.agentEdit, after.agentEdit) };
}

// A workspace written: one { by, text } a change (joining and leaving are the person's own).
function workspaceChanges(before, after){
  if (!after) return [];
  const out = [];
  if (!before) return [{ by: '', text: 'Set up its workspace' }];
  const was = (before.joined || []).map(lower), now = (after.joined || []).map(lower);
  now.filter((e) => was.indexOf(e) < 0).forEach((e) => out.push({ by: e, text: 'Joined the project' }));
  was.filter((e) => now.indexOf(e) < 0).forEach((e) => out.push({ by: e, text: 'Left the project' }));
  if (!same(before.meeting, after.meeting)) out.push({ by: '', text: after.meeting ? (before.meeting ? 'Changed its meeting' : 'Set up its meeting') : 'Removed its meeting' });
  if (!before.repoName && after.repoName) out.push({ by: '', text: 'Made its repository, ' + after.repoName });
  if (!before.pausedAt !== !after.pausedAt) out.push({ by: '', text: after.pausedAt ? 'Paused' : 'Resumed' });
  if (!before.completedAt !== !after.completedAt) out.push({ by: '', text: after.completedAt ? 'Completed' : 'Reopened' });
  if (!(before.work && before.work.on) && after.work && after.work.on) out.push({ by: '', text: 'Added its board' });
  return out;
}

module.exports = { CARD_FIELDS, cardChange, workspaceChanges, list };
