// /meeting in Slack (#325, 2026-11-11): a meeting with everyone in the channel, invited from the lab's
// Google account. Once, or every 1–4 weeks (2026-11-30). The Calendar's + Add meeting (meeting-new.html, the
// `meeting` callable) and the agents' `meetings` tool are the same thing from BOLD.OS: one check
// (checkMeeting), one queue (oneOffMeetings), one event (eventOf). Pure: the form, reading it back, the
// check and the Calendar event. The I/O is in index.js (handleMeetingCommand, handleMeetingSubmit,
// meetingChannel, exports.meeting, onOneOffMeeting).
'use strict';

const TZ = 'Europe/London';
const LENGTHS = [15, 30, 45, 60, 90, 120, 180];
const MAX_GUESTS = 100;
const CALLBACK = 'one_off_meeting';
const SUGGEST = 'meeting_suggest', PICK = 'meeting_pick';
const { wallToMs } = require('./busy');
const okMinutes = (m) => m >= 5 && m <= 480 && m % 5 === 0;
// How often: 0 once, else every n weeks.
const REPEATS = [[0, 'Once'], [1, 'Every week'], [2, 'Every 2 weeks'], [3, 'Every 3 weeks'], [4, 'Every 4 weeks']];
const okEvery = (n) => REPEATS.some((x) => x[0] === n);
const repeatText = (n) => n ? (n === 1 ? 'every week' : 'every ' + n + ' weeks') : '';

// Pure: a channel's members' Slack ids and the roster (people/{slackId} → { email, name }) →
// { emails, names, others } of whom to invite (lowercase, once each); `others` counts the members with
// no BOLD.OS address (bots, apps, people from outside BOLD), who aren't invited.
function inviteesOf(ids, people){
  const emails = [], names = [];
  let others = 0;
  (ids || []).forEach(function(id){
    const p = people && people[id];
    const e = String((p && p.email) || '').trim().toLowerCase();
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(e)) { others++; return; }
    if (emails.indexOf(e) >= 0) return;
    emails.push(e); names.push(String(p.name || e.split('@')[0]));
  });
  return { emails, names, others };
}

// Pure: the next whole hour from `now` (ms), at least 30 minutes away, as Unix seconds.
function nextSlot(now){
  const h = 3600000;
  let t = Math.ceil(now / h) * h;
  if (t - now < 30 * 60000) t += h;
  return Math.floor(t / 1000);
}

// Pure: names as a sentence, cut short past `max` characters ("Ana, Ben and 12 others").
function namesText(names, max){
  const all = names.slice().sort(function(a, b){ return a.localeCompare(b); });
  const join = function(xs, rest){
    if (rest) return xs.join(', ') + ' and ' + rest + (rest === 1 ? ' other' : ' others');
    return xs.length > 1 ? xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1] : (xs[0] || '');
  };
  for (let n = all.length; n > 0; n--) {
    const s = join(all.slice(0, n), all.length - n);
    if (s.length <= (max || 2000)) return s;
  }
  return all.length + ' people';
}

// ---------- what's typed after /meeting: "Reading group tomorrow at 1pm for 30min" ----------
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
// Pure: the calendar date (y, m0, d) it is at `now` in `tz`.
function dateIn(now, tz){
  const p = {};
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
    .formatToParts(new Date(now)).forEach((x) => { p[x.type] = Number(x.value); });
  return { y: p.year, m: p.month - 1, d: p.day, h: p.hour, mi: p.minute };
}
const addDays = (o, n) => { const t = new Date(Date.UTC(o.y, o.m, o.d + n)); return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate() }; };
// Pure: the text → { title, start (ms) or null, minutes or null }, its times in `tz` (the person's own,
// from Slack; London if unknown). Understands today, tomorrow, a weekday ("monday", "next mon"), a date
// ("12 Nov", "Nov 12th", "12/11", "2026-11-12"), a time ("1pm", "1:30 pm", "13:00", "noon", "at 9") and a
// length ("for 30min", "for 1h", "for 1.5 hours", "for an hour", "for 1h30"). What's left is the title.
function parseText(text, now, tz){
  tz = tz || TZ;
  let t = ' ' + String(text || '').replace(/\s+/g, ' ').trim() + ' ';
  const take = (re) => { const m = t.match(re); if (m) t = t.replace(m[0], ' '); return m; };
  const today = dateIn(now, tz);
  let minutes = null, date = null, hm = null;
  // The length.
  let m = take(/ for (an?|one|\d+(?:\.\d+)?) ?(h(?:ours?|rs?)?|m(?:in(?:ute)?s?)?)(?: ?(\d+) ?m(?:in(?:ute)?s?)?|(\d{2}))? /i);
  if (m) {
    const n = /^(an?|one)$/i.test(m[1]) ? 1 : Number(m[1]);
    minutes = Math.round(/^h/i.test(m[2]) ? n * 60 + Number(m[3] || m[4] || 0) : n);
  } else if ((m = take(/ for (\d{1,2}):(\d{2}) /i))) minutes = Number(m[1]) * 60 + Number(m[2]);
  // The time.
  if ((m = take(/ (?:at )?(noon|midday) /i))) hm = [12, 0];
  else if ((m = take(/ (?:at )?(\d{1,2})(?:[:.](\d{2}))? ?(am|pm) /i))) hm = [Number(m[1]) % 12 + (/pm/i.test(m[3]) ? 12 : 0), Number(m[2] || 0)];
  else if ((m = take(/ (?:at )?([01]?\d|2[0-3])[:.]([0-5]\d) /i))) hm = [Number(m[1]), Number(m[2])];
  else if ((m = take(/ at (\d{1,2}) /i))) { const h = Number(m[1]); hm = [h >= 1 && h <= 7 ? h + 12 : h, 0]; }   // "at 3": the afternoon
  if (hm && (hm[0] > 23 || hm[1] > 59)) hm = null;
  // The day.
  if ((m = take(/ (?:on )?today /i))) date = today;
  else if ((m = take(/ (?:on )?tomorrow /i))) date = addDays(today, 1);
  else if ((m = take(/ (?:on )?(\d{4})-(\d{2})-(\d{2}) /))) date = { y: +m[1], m: +m[2] - 1, d: +m[3] };
  else if ((m = take(new RegExp(' (?:on )?(?:(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*,? )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ' + MON + ' ', 'i'))) ||
           (m = take(new RegExp(' (?:on )?(?:(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*,? )?' + MON + ' (\\d{1,2})(?:st|nd|rd|th)? ', 'i')))) {
    const num = /^\d/.test(m[1]) ? m[1] : m[2], mon = /^\d/.test(m[1]) ? m[2] : m[1];
    date = { y: today.y, m: MONTHS.indexOf(mon.slice(0, 3).toLowerCase()), d: Number(num) };
    if (Date.UTC(date.y, date.m, date.d) < Date.UTC(today.y, today.m, today.d)) date.y++;
  } else if ((m = take(/ (?:on )?(\d{1,2})\/(\d{1,2}) /))) {   // day/month, as in the UK
    date = { y: today.y, m: Number(m[2]) - 1, d: Number(m[1]) };
    if (Date.UTC(date.y, date.m, date.d) < Date.UTC(today.y, today.m, today.d)) date.y++;
  } else if ((m = take(/ (?:on )?(next |this )?(sun|mon|tue|wed|thu|fri|sat)[a-z]* /i))) {
    const want = DAYS.findIndex((x) => x.startsWith(m[2].toLowerCase()));
    const dow = new Date(Date.UTC(today.y, today.m, today.d)).getUTCDay();
    let add = (want - dow + 7) % 7;
    if (add === 0) add = 7;
    if (/next/i.test(m[1] || '') && add < 7) add += 7;
    date = addDays(today, add);
  }
  if (date && (date.m < 0 || date.d < 1 || date.d > 31)) date = null;
  // A time with no day: today if it's still to come, else tomorrow; a day with no time: 10:00.
  let start = null;
  if (date || hm) {
    const h = hm || [10, 0];
    let d = date || today;
    start = wallToMs(d.y, d.m, d.d, h[0], h[1], 0, tz);
    if (!date && start <= now) { d = addDays(today, 1); start = wallToMs(d.y, d.m, d.d, h[0], h[1], 0, tz); }
  }
  const title = t.replace(/\s+/g, ' ').trim().replace(/^[-–:,]\s*|\s*[-–:,]$/g, '');
  return { title, start, minutes: minutes && okMinutes(minutes) ? minutes : null };
}

// Pure: the form's title. What was typed, else "<channel> meeting"; none for a group DM (Slack's
// 'privategroup', which has no name to give), so its invite isn't called "this conversation meeting".
function defaultTitle(typed, channelName){
  const t = String(typed || '').trim(), n = String(channelName || '').trim();
  if (t) return t;
  return n && n !== 'privategroup' && n !== 'directmessage' ? n + ' meeting' : '';
}

// Pure: the form. in: { triggerId, title, channelId, channelName, names, others, now }.
function formView(o){
  const typed = okMinutes(Number(o.minutes)) ? Number(o.minutes) : 60;
  const lengths = LENGTHS.concat(LENGTHS.indexOf(typed) < 0 ? [typed] : []).sort(function(a, b){ return a - b; }).map(function(m){
    const text = m < 60 ? m + ' minutes' : m === 60 ? '1 hour' : m % 60 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min' : (m / 60) + ' hours';
    return { text: { type: 'plain_text', text }, value: String(m) };
  });
  const repeats = REPEATS.map(function(x){ return { text: { type: 'plain_text', text: x[1] }, value: String(x[0]) }; });
  const who = 'Invites the ' + (o.names.length === 1 ? 'one person' : o.names.length + ' people') + ' in #' + o.channelName +
    ' from the lab’s Google account, with a Google Meet unless you give a link; every guest can change it: ' + namesText(o.names, 2200) + '.' +
    (o.others ? ' ' + o.others + (o.others === 1 ? ' member with no BOLD.OS account (a bot, or someone from outside BOLD) isn’t' : ' members with no BOLD.OS account (bots, or people from outside BOLD) aren’t') + ' invited.' : '');
  return { trigger_id: o.triggerId, view: {
    type: 'modal', callback_id: CALLBACK, title: { type: 'plain_text', text: 'Set up a meeting' },
    submit: { type: 'plain_text', text: 'Send the invites' }, close: { type: 'plain_text', text: 'Cancel' },
    private_metadata: JSON.stringify({ channel: o.channelId, name: o.channelName, tz: o.tz || TZ }),
    blocks: [
      { type: 'input', block_id: 'title', label: { type: 'plain_text', text: 'Title' },
        element: Object.assign({ type: 'plain_text_input', action_id: 'v', max_length: 200 }, o.title ? { initial_value: String(o.title).slice(0, 200) } : {}) },
      { type: 'input', block_id: 'minutes', label: { type: 'plain_text', text: 'How long' },
        element: { type: 'static_select', action_id: 'v', options: lengths, initial_option: lengths.find(function(x){ return x.value === String(typed); }) } },
      { type: 'input', block_id: 'when', label: { type: 'plain_text', text: 'When' },
        element: { type: 'datetimepicker', action_id: 'v', initial_date_time: o.start > o.now ? Math.floor(o.start / 1000) : nextSlot(o.now) } },
      { type: 'actions', block_id: 'sg_go', elements: [{ type: 'button', action_id: SUGGEST, text: { type: 'plain_text', text: 'Suggest a time' }, value: 'go' }] },
      { type: 'input', block_id: 'repeat', label: { type: 'plain_text', text: 'Repeats' },
        element: { type: 'static_select', action_id: 'v', options: repeats, initial_option: repeats[0] } },
      { type: 'input', block_id: 'notes', optional: true, label: { type: 'plain_text', text: 'Description' },
        element: { type: 'plain_text_input', action_id: 'v', multiline: true, max_length: 3000, placeholder: { type: 'plain_text', text: 'What it’s about, an agenda' } } },
      { type: 'input', block_id: 'link', optional: true, label: { type: 'plain_text', text: 'Meeting link' },
        element: { type: 'plain_text_input', action_id: 'v', max_length: 500, placeholder: { type: 'plain_text', text: 'https://… (empty: a new Google Meet)' } } },
      { type: 'context', elements: [{ type: 'mrkdwn', text: who.replace(/[&<>]/g, function(c){ return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }) }] },
    ] } };
}

// Pure: a meeting from anywhere (the Slack form, the Calendar's form, an agent) → { title, start (ms),
// minutes, notes, link, every } or { errors: { title | when | minutes | link | repeat: message } }.
function checkMeeting(raw, now){
  const title = String(raw.title || '').trim().slice(0, 200);
  const start = Number(raw.start), minutes = Number(raw.minutes), every = Number(raw.every || 0);
  const notes = String(raw.notes || '').trim().slice(0, 3000);
  const link = String(raw.link || '').trim();
  const errors = {};
  if (!title) errors.title = 'Give it a title.';
  if (!(start > 0)) errors.when = 'Choose when.';
  else if (start < now - 5 * 60000) errors.when = 'That’s in the past.';
  else if (start > now + 366 * 86400000) errors.when = 'Choose a time within a year.';
  if (!okMinutes(minutes)) errors.minutes = 'Choose how long.';
  if (link && !(link.length <= 500 && /^https:\/\/[^\s"<>]+$/.test(link))) errors.link = 'Give a link starting with https://';
  if (!okEvery(every)) errors.repeat = 'Choose how often it repeats.';
  if (Object.keys(errors).length) return { errors };
  return { title, start, minutes, notes, link, every };
}
// Pure: the submitted form (view.state.values) → checkMeeting's, its errors keyed by the form's blocks.
function meetingOf(values, now){
  const v = values || {}, el = function(b){ return (v[b] && v[b].v) || {}; };
  // When: its block is 'when', or 'when-<ms>' once a suggestion was picked (a new block takes the new time).
  const whenKey = Object.keys(v).filter(function(k){ return /^when(-\d+)?$/.test(k); }).pop() || 'when';
  const m = checkMeeting({ title: el('title').value, start: Number(el(whenKey).selected_date_time) * 1000,
    minutes: (el('minutes').selected_option || {}).value, notes: el('notes').value, link: el('link').value,
    every: (el('repeat').selected_option || {}).value }, now);
  if (m.errors && m.errors.when) { m.errors[whenKey] = m.errors.when; if (whenKey !== 'when') delete m.errors.when; }
  return m;
}

// ---------- Suggest a time (the form's button) ----------
// Pure: the view Slack sends back (payload.view) → one views.update takes.
function viewOf(v){
  return { type: 'modal', callback_id: v.callback_id, title: v.title, submit: v.submit, close: v.close, private_metadata: v.private_metadata,
    blocks: (v.blocks || []).map(function(b){ return JSON.parse(JSON.stringify(b)); }) };
}
// Pure: "Thu 12 Nov, 14:00" in `tz`.
function slotText(start, tz){
  const f = function(o){ return new Intl.DateTimeFormat('en-GB', Object.assign({ timeZone: tz || TZ }, o)).format(new Date(start)); };
  return f({ weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '') + ', ' + f({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}
const mrk = function(t){ return String(t).replace(/[&<>]/g, function(c){ return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }); };
// Pure: the view with what Suggest a time found under its button, in place of what was there:
// { status } (a line, while it looks), or { slots: suggestOnce's, tz, fromCalendar: [names], none: [names], failed: [names] }.
function withSuggestions(view, o){
  const blocks = view.blocks.filter(function(b){ return !/^sg_(list|note)/.test(b.block_id || ''); });
  const at = blocks.findIndex(function(b){ return b.block_id === 'sg_go'; });
  const add = [];
  if (o.status) add.push({ type: 'context', block_id: 'sg_note', elements: [{ type: 'mrkdwn', text: mrk(o.status) }] });
  else {
    const slots = o.slots || [], all = slots.length && slots.every(function(x){ return x.free === x.of; });
    const whose = (o.fromCalendar || []).length
      ? 'From the calendars of ' + namesText(o.fromCalendar, 600) + ', and everyone’s BOLD.OS meetings.'
      : 'From everyone’s BOLD.OS meetings: nobody here has added a calendar.';
    const none = (o.fromCalendar || []).length && (o.none || []).length
      ? ' ' + namesText(o.none, 600) + ((o.none.length === 1) ? ' hasn’t' : ' haven’t') + ' added a calendar (on their BOLD.OS profile).' : '';
    const failed = (o.failed || []).length ? ' Couldn’t read a calendar of ' + namesText(o.failed, 300) + '.' : '';
    const head = !slots.length ? 'No time found in the next two weeks.' : all ? 'Everyone’s free at these times (weekdays, 09:00–18:00 London, the next two weeks).'
      : 'No time suits everyone: these suit the most people (weekdays, 09:00–18:00 London, the next two weeks).';
    add.push({ type: 'context', block_id: 'sg_note', elements: [{ type: 'mrkdwn', text: mrk((head + ' ' + whose + none + failed).slice(0, 2900)) }] });
    if (slots.length) add.push({ type: 'actions', block_id: 'sg_list', elements: slots.slice(0, 5).map(function(x){
      return { type: 'button', action_id: PICK + '_' + x.start, value: String(x.start),
        text: { type: 'plain_text', text: (slotText(x.start, o.tz) + (x.free < x.of ? ' (' + x.free + ' of ' + x.of + ')' : '')).slice(0, 75) } };
    }) });
  }
  blocks.splice(at + 1, 0, ...add);
  return Object.assign({}, view, { blocks });
}
// Pure: the view with When set to `start` (ms): a new block id, so Slack takes the new time rather than keeping what was there.
function withWhen(view, start){
  return Object.assign({}, view, { blocks: view.blocks.map(function(b){
    if (!/^when(-\d+)?$/.test(b.block_id || '')) return b;
    return Object.assign({}, b, { block_id: 'when-' + start, element: Object.assign({}, b.element, { initial_date_time: Math.floor(start / 1000) }) });
  }) });
}
// Pure: the length chosen on the form (view.state.values), or 60.
function minutesOf(values){
  const m = Number((((values || {}).minutes || {}).v || {}).selected_option && values.minutes.v.selected_option.value);
  return okMinutes(m) ? m : 60;
}

// Pure: the meeting and its guests → the Calendar event (POST …/events?conferenceDataVersion=1&sendUpdates=all).
function eventOf(m, emails, requestId, footer){
  const ev = {
    summary: m.title,
    description: [m.notes, footer].filter(Boolean).join('\n\n'),
    start: { dateTime: new Date(m.start).toISOString(), timeZone: TZ },
    end: { dateTime: new Date(m.start + m.minutes * 60000).toISOString(), timeZone: TZ },
    attendees: emails.map(function(e){ return { email: e }; }),
    // Every guest can change it in their own calendar (whoever made it among them), as Google's
    // "Modify event" (2026-11-11): Google has no co-owner of one event besides the lab's account.
    guestsCanModify: true, guestsCanInviteOthers: true,
  };
  if (m.link) ev.location = m.link;
  else ev.conferenceData = { createRequest: { requestId, conferenceSolutionKey: { type: 'hangoutsMeet' } } };
  // Repeating: its London wall time, so Google keeps it there when the clocks change.
  if (m.every) {
    ev.start.dateTime = londonWall(m.start); ev.end.dateTime = londonWall(m.start + m.minutes * 60000);
    ev.recurrence = ['RRULE:FREQ=WEEKLY;INTERVAL=' + m.every];
  }
  return ev;
}
const pad = (n) => String(n).padStart(2, '0');
// Pure: ms → "2026-11-12T14:00:00" in London.
function londonWall(t){
  const x = dateIn(t, TZ);
  return x.y + '-' + pad(x.m + 1) + '-' + pad(x.d) + 'T' + pad(x.h) + ':' + pad(x.mi) + ':00';
}
// Pure: the meeting → what the Calendar page draws (as a project's: { day, time, minutes, every, until? }
// and its first date, eventStart); once, it ends on its first date.
function calendarOf(m){
  const w = londonWall(m.start), date = w.slice(0, 10);
  const day = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][new Date(date + 'T12:00:00Z').getUTCDay()];
  const meeting = Object.assign({ day, time: w.slice(11, 16), minutes: m.minutes, every: m.every || 1 }, m.every ? {} : { until: date }, m.link ? { link: m.link } : {});
  return { meeting, eventStart: date };
}

// Pure: whether it's over: a one-off one once it has ended, a repeating one never.
const isOver = (rec, now) => !rec.every && rec.start + rec.minutes * 60000 <= now;
// Pure: a meeting (oneOffMeetings) changed from the Calendar, to: { title, time (London), minutes, and date (once) or
// day (repeating: 'MO'…, every date from the next one on) } → { error }, or { patch (the record's), event (Google's) },
// both empty when nothing changed, and the times only when they did (a new title emails nobody).
function changeOf(rec, to, now){
  to = to || {};
  if (isOver(rec, now)) return { error: 'It’s over.' };
  const was = calendarOf(rec), time = String(to.time || ''), hm = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time), minutes = Number(to.minutes);
  const title = String(to.title || '').trim().slice(0, 200), day = rec.every ? String(to.day || '') : '', date = rec.every ? '' : String(to.date || '');
  if (!title) return { error: 'Give it a title.' };
  const days = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
  if (!hm || (rec.every ? days.indexOf(day) < 0 : !/^\d{4}-\d{2}-\d{2}$/.test(date))) return { error: 'Choose a day and a time.' };
  const patch = {}, event = {};
  if (title !== rec.title) { patch.title = title; event.summary = title; }
  if (time === was.meeting.time && minutes === rec.minutes && (rec.every ? day === was.meeting.day : date === was.eventStart)) return { patch, event };
  const at = (iso) => { const p = iso.split('-').map(Number); return wallToMs(p[0], p[1] - 1, p[2], +hm[1], +hm[2], 0, TZ); };
  let start;
  if (!rec.every) start = at(date);
  else {
    // The week of its next date, so one every few weeks keeps its weeks; that day gone already, its next week on.
    const add = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
    const old = was.meeting.time.split(':').map(Number);
    const oldAt = (iso) => { const p = iso.split('-').map(Number); return wallToMs(p[0], p[1] - 1, p[2], old[0], old[1], 0, TZ); };
    let next = was.eventStart;
    while (oldAt(next) <= now) next = add(next, 7 * rec.every);
    let iso = add(next, days.indexOf(day) - days.indexOf(was.meeting.day));
    while (at(iso) <= now) iso = add(iso, 7 * rec.every);
    start = at(iso);
  }
  const m = checkMeeting({ title, start, minutes, link: rec.link, every: rec.every }, now);
  if (m.errors) return { error: Object.values(m.errors).join(' ') };
  Object.assign(patch, { start, minutes }, calendarOf({ start, minutes, every: rec.every, link: rec.link }));
  const t = eventOf({ title, start, minutes, link: rec.link, every: rec.every }, [], '', '');
  event.start = t.start; event.end = t.end;
  return { patch, event };
}

// Pure: "Thu 12 Nov, 14:00–15:00 (London)", then ", every 2 weeks" when it repeats.
function whenText(start, minutes, every){
  const f = function(t, o){ return new Intl.DateTimeFormat('en-GB', Object.assign({ timeZone: TZ }, o)).format(new Date(t)); };
  const hm = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  return f(start, { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '') + ', ' +
    f(start, hm) + '–' + f(start + minutes * 60000, hm) + ' (London)' + (every ? ', ' + repeatText(every) : '');
}

module.exports = { isOver, changeOf, REPEATS, checkMeeting, calendarOf, londonWall, repeatText, TZ, LENGTHS, SUGGEST, PICK, viewOf, slotText, withSuggestions, withWhen, minutesOf, parseText, MAX_GUESTS, CALLBACK, inviteesOf, nextSlot, namesText, defaultTitle, formView, meetingOf, eventOf, whenText };
