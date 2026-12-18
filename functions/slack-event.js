// /event in Slack: an event registered from a message, by whoever can edit Events (BOLD-internal and
// above). The message is read by BOLD's own LLM (functions/sofya.js) into a title, all-day dates (the
// year guessed when it isn't given), a place, a description and a kind: an existing recurring event
// (an 'editions' series, so one sits under it) or a one-off (a talk, a workshop…). A preview modal,
// opened at once and filled in by onEventDraft, is the go-ahead: fixing anything there is part of it.
// Saving (index.js) makes the event released, inviting BOLD-internal and above for its days (the
// Calendar side is functions/series.js syncOccurrence, which keeps the invitation in line as the event
// changes), on probation, and links it to the Slack thread. Pure but for the LLM (index.js onEventDraft).
// A pilot (index.js, the event-from-slack feature): confirming creates nothing and shows the testers
// outcomeText's note of what it would do; it does it for real once the feature is live.
'use strict';

const TZ = 'Europe/London';
const CALLBACK = 'slack_event';
const AGENDA_TBC = '(Agenda TBC)';
const ONE_OFF = [['talk', 'Talk'], ['workshop', 'Workshop'], ['seminar', 'Seminar'], ['social', 'Social'], ['other', 'Other']];
const VISIBILITY = [['public', 'Anyone, even signed out'], ['everyone', 'Everyone signed in'], ['associate', 'BOLD-associate and above'],
  ['internal', 'BOLD-internal and above'], ['staff', 'BOLD-staff and above'], ['exec', 'BOLD-exec']];
// Who can see it, in the preview: an event invites BOLD-internal and above, so it can't be for fewer
// than that (or it would invite people who can't see it). A series' editions take their series'.
const VISIBLE = VISIBILITY.slice(0, 4);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => y + '-' + pad(m + 1) + '-' + pad(d);
const todayIso = (now) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(now));
function parseDate(s){
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]
    ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null;
}
const validDate = (s) => !!parseDate(s);
// Pure: 'YYYY-MM-DD' before `today` → the same day, later years (at most two on).
function notPast(s, today){
  let p = parseDate(s);
  if (!p) return s;
  for (let i = 0; i < 2 && iso(p.y, p.m, p.d) < today; i++) p = Object.assign({}, p, { y: p.y + 1 });
  return iso(p.y, p.m, p.d);
}
// Pure: the dates the LLM gave, made safe → { startDate, endDate } (each 'YYYY-MM-DD' or null).
function datesOf(raw, today){
  const start = validDate(raw.startDate) ? notPast(raw.startDate, today) : null;
  let end = validDate(raw.endDate) ? notPast(raw.endDate, today) : (start || '');
  if (start && end && end < start) end = start;   // it can't end before it starts
  return { startDate: start, endDate: end || null };
}

// Pure: the LLM's parse of the message → the preview's fields. Best effort: anything it couldn't
// read stays empty, for whoever confirms to fill in (the modal is always editable). `series` is
// [{ id, title }] of the lab's recurring events ('editions'); the kind is one of them, else a one-off.
function normalize(raw, o){
  raw = raw && typeof raw === 'object' ? raw : {};
  const series = (o.series || []).filter((s) => s && s.id);
  const id = (x) => (series.filter((s) => s.id === x)[0] || {}).id || '';
  const kind = id(raw.seriesId) || (ONE_OFF.some((k) => k[0] === raw.category) ? raw.category : 'other');
  const d = datesOf(raw, o.today);
  return {
    title: String(raw.title || '').trim().slice(0, 120),
    startDate: d.startDate, endDate: d.endDate,
    place: String(raw.place || '').trim().slice(0, 200),
    description: String(raw.description || '').trim().slice(0, 5000),
    kind: kind,
  };
}

// Pure: the LLM's prompt. `series`: [{ id, title }]; `today`: 'YYYY-MM-DD'.
function parsePrompt(o){
  const list = (o.series || []).length
    ? (o.series || []).map((s) => s.id + ': ' + s.title).join('\n')
    : '(none)';
  const system = 'You are BOLD.OS. You register an event someone announced on Slack. Read the announcement and answer with JSON only, as ' +
    '{ "title", "startDate", "endDate", "place", "description", "seriesId", "category" }. ' +
    'title: the event\'s name, plain (drop greetings, "save the date" and the call to reply). ' +
    'startDate and endDate: "YYYY-MM-DD"; an event lasts all day, so no times. When no year is given, use the next upcoming occurrence relative to today. ' +
    'endDate equals startDate for a one-day event. ' +
    'place: where it is, "" if not said. ' +
    'description: the announcement, cleaned into a short plain description (a couple of sentences), keeping what it says. ' +
    'seriesId: the id of the recurring event it is an edition of, from the list below, or "" if it is not one. ' +
    'category: one of talk, workshop, seminar, social, other, for a one-off; "" when it is an edition of a series. ' +
    'Do not invent facts; when unsure, leave a field empty.';
  const user = 'Today is ' + o.today + ' (in London).\n' +
    'The lab\'s recurring events (seriesId, by id):\n' + list + '\n\n' +
    'The announcement:\n' + String(o.text || '').slice(0, 8000);
  return { system, user };
}

// Pure: the kind's label, for the modal's select.
function kindLabel(kind, series){
  const s = (series || []).filter((x) => x.id === kind)[0];
  if (s) return s.title;
  const k = ONE_OFF.filter((x) => x[0] === kind)[0];
  return k ? k[1] : 'Other';
}
// Pure: the kind's select options: the one-offs, and the lab's recurring events.
function kindOptions(series){
  const groups = [{ label: { type: 'plain_text', text: 'One-off' }, options: ONE_OFF.map((k) => ({ text: { type: 'plain_text', text: k[1] }, value: k[0] })) }];
  if ((series || []).length) groups.push({ label: { type: 'plain_text', text: 'An existing series' }, options: (series || []).map((s) => ({ text: { type: 'plain_text', text: s.title.slice(0, 75) }, value: s.id })) });
  return groups;
}
const visibleOptions = VISIBLE.map((v) => ({ text: { type: 'plain_text', text: v[1] }, value: v[0] }));
const visibleLabel = (v) => (VISIBILITY.filter((x) => x[0] === v)[0] || [])[1] || v;

// Pure: the description that gets saved: for a multi-day event without an agenda yet, "(Agenda TBC)"
// at the end (it goes when the agenda is added — the event's description is what the Calendar shows).
function eventDescription(description, multiDay){
  description = String(description || '').trim();
  if (!multiDay || description.indexOf(AGENDA_TBC) >= 0) return description;
  return (description ? description + '\n\n' : '') + AGENDA_TBC;
}

// Pure: what confirming would do, for the pilot's note to its testers (in pilot, nothing is created
// until the feature is live — this is what they see instead, so they can check it without anyone else hearing).
// `f` is viewFrom's, with `visibleTo` set to what would be saved (a series' own, when it is one).
function outcomeText(f, series){
  const kind = kindLabel(f.kind, series);
  const when = f.startDate ? whenText(f.startDate, f.endDate || f.startDate) : '';
  const multiDay = !!(f.startDate && f.endDate && f.endDate > f.startDate);
  const lines = [
    'Confirming would:',
    '· add *' + f.title + '* to Events as ' + kind + (when ? ', ' + when : ''),
    '· let ' + visibleLabel(f.visibleTo || 'internal') + ' see it there',
    '· send a Google Calendar invitation, all day, to BOLD-internal and above for its days',
  ];
  if (multiDay) lines.push('· mark it “' + AGENDA_TBC + '” until the agenda is in');
  lines.push('· put it on probation for 7 days, and link it to this Slack thread so your replies update it');
  return lines.join('\n');
}

// Pure: the preview modal. `p` is normalize's (or, while it reads, a partial and `reading`); `series`
// is [{ id, title }]; `meta` is what private_metadata keeps (who, where).
function previewView(o){
  const p = o.p || {}, series = o.series || [];
  const multiDay = !!(p.startDate && p.endDate && p.endDate > p.startDate);
  const blocks = [
    { type: 'input', block_id: 'title', label: { type: 'plain_text', text: 'Title' },
      element: Object.assign({ type: 'plain_text_input', action_id: 'v', max_length: 120 }, p.title ? { initial_value: p.title } : {}) },
    { type: 'input', block_id: 'kind', label: { type: 'plain_text', text: 'What kind of event' },
      element: { type: 'static_select', action_id: 'v',
        initial_option: { text: { type: 'plain_text', text: kindLabel(p.kind, series).slice(0, 75) }, value: p.kind || 'other' },
        option_groups: kindOptions(series) } },
    { type: 'input', block_id: 'start', label: { type: 'plain_text', text: 'Starts' },
      element: Object.assign({ type: 'datepicker', action_id: 'v' }, p.startDate ? { initial_date: p.startDate } : {}) },
    { type: 'input', block_id: 'end', optional: true, label: { type: 'plain_text', text: 'Ends' },
      element: Object.assign({ type: 'datepicker', action_id: 'v' }, (p.endDate && p.endDate !== p.startDate) ? { initial_date: p.endDate } : {}) },
    { type: 'input', block_id: 'place', optional: true, label: { type: 'plain_text', text: 'Place' },
      element: Object.assign({ type: 'plain_text_input', action_id: 'v', max_length: 200 }, p.place ? { initial_value: p.place } : {}) },
    { type: 'input', block_id: 'description', optional: true, label: { type: 'plain_text', text: 'Description' },
      element: { type: 'plain_text_input', action_id: 'v', multiline: true, max_length: 5000, initial_value: eventDescription(p.description, multiDay).slice(0, 5000) } },
    { type: 'input', block_id: 'visible', label: { type: 'plain_text', text: 'Who can see it' },
      element: { type: 'static_select', action_id: 'v', disabled: series.some((s) => s.id === (p.kind || '')),
        initial_option: (visibleOptions.filter((x) => x.value === (p.visible || 'internal'))[0]) || visibleOptions[3],
        options: visibleOptions } },
  ];
  const pilotNote = o.pilot ? ' Pilot: nothing is created until it’s live on Settings › Features; confirming shows the testers what it would do.' : '';
  const mrk = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: mrk(o.reading
    ? 'Reading the title, dates and kind — one moment. Fix anything that is wrong before you create it.' + pilotNote
    : ((o.pilot ? 'Pilot — it would be ' : 'Creating it: ') + kindLabel(p.kind, series) + (p.startDate ? ', ' + whenText(p.startDate, p.endDate || p.startDate) : '') +
      ' — on BOLD.OS and the Calendar, a Google Calendar invitation to BOLD-internal and above for its days, on probation for 7 days, and a link back to this Slack thread.' + pilotNote).slice(0, 2900)) }] });
  return {
    type: 'modal', callback_id: CALLBACK,
    title: { type: 'plain_text', text: o.reading ? 'New event' : 'Check the event' },
    submit: { type: 'plain_text', text: 'Create the event' }, close: { type: 'plain_text', text: 'Cancel' },
    private_metadata: JSON.stringify(o.meta || {}), blocks,
  };
}

// Pure: the submitted modal (view.state.values) → the event's fields, or { errors } (keyed by block).
function viewFrom(values, series){
  values = values || {};
  const el = (b) => (values[b] && values[b].v) || {};
  const title = String(el('title').value || '').trim();
  const kind = String((el('kind').selected_option || {}).value || '');
  const start = String(el('start').selected_date || '');
  let end = String(el('end').selected_date || '');
  const place = String(el('place').value || '').trim();
  const description = String(el('description').value || '').trim();
  const visible = String((el('visible').selected_option || {}).value || '');
  const errors = {};
  if (!title) errors.title = 'Give it a title.';
  if (!ONE_OFF.some((k) => k[0] === kind) && !(series || []).some((s) => s.id === kind)) errors.kind = 'Choose a kind.';
  if (!validDate(start)) errors.start = 'Choose when it starts.';
  if (end && !validDate(end)) errors.end = 'Choose a day it ends.';
  else if (end && validDate(start) && end < start) errors.end = 'It has to end on or after the day it starts.';
  if (place.length > 200) errors.place = 'Keep the place under 200 characters.';
  if (description.length > 5000) errors.description = 'Keep the description under 5000 characters.';
  if (!VISIBLE.some((v) => v[0] === visible)) errors.visible = 'Choose who can see it.';
  if (Object.keys(errors).length) return { errors };
  return { title, kind, startDate: start, endDate: end || start, place, description, visible };
}

// Pure: "3–5 March 2026"; across months or years, both in full.
function whenText(start, end){
  const a = parseDate(start), b = parseDate(end || start);
  if (!a) return '';
  const full = (p) => p.d + ' ' + MONTHS[p.m] + ' ' + p.y;
  if (start === (end || start)) return full(a);
  if (a.y === b.y && a.m === b.m) return a.d + '–' + full(b);
  if (a.y === b.y) return a.d + ' ' + MONTHS[a.m] + ' – ' + full(b);
  return full(a) + ' – ' + full(b);
}

module.exports = { CALLBACK, AGENDA_TBC, ONE_OFF, VISIBILITY, VISIBLE, TZ, todayIso, parseDate, validDate, notPast, datesOf, normalize, parsePrompt, kindLabel, kindOptions, eventDescription, visibleLabel, outcomeText, previewView, viewFrom, whenText };
