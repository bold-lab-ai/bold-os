// /event: an announcement on Slack becomes an event (2026-12-22). A message with /event as its first
// or last word, from whoever can edit Events (BOLD-internal and above): the lab's LLM reads the whole
// announcement (its title, days, place, description, its agenda if it's in there, and which series it's
// an edition of), and the person gets a DM with the fields in a form to fix anything and confirm, as
// /meeting's. On confirm, the event is made released, on probation as anything added to a list, under
// its series if there is one; its all-day Google Calendar invitation goes to BOLD-internal and above
// (functions/series.js syncOccurrence), "(Agenda TBC)" in its days' title until the agenda is in; the
// bot replies in the announcement's thread with the event's link, and the event page links back to the
// thread. A reply in the thread with the agenda updates the same invitation.
// Pilot (settings/pilot, its key below): only a tester's /event is answered, and everything is real but
// tester-only: the event is made with pilot: true and pilotTesters, so only the testers see it
// (firestore.rules) and its invitation goes to them alone (syncOccurrence); its Slack messages go to
// them (postInChannel, pilotSlack). The channel check (below) is for the live only: the pilot is tested
// in a channel of the tester's own.
'use strict';

const { render } = require('./prompt-list');
const { rank } = require('./access');
const lists = require('./collections');

const KEY = 'event-from-slack';
const CALLBACK = 'event_from_slack';
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const lower = (e) => String(e || '').trim().toLowerCase();

// Pure: a message's text with /event as a whole word at its start or its end
// → { text: the announcement }, or null (not one, or one with nothing to read).
function detect(text){
  const t = String(text || '').trim();
  const m = /^\/event(?:\s+([\s\S]+))?$/.exec(t) || /^([\s\S]+?)\s+\/event$/.exec(t);
  if (!m) return null;
  const announcement = String(m[1] || '').trim();
  return announcement ? { text: announcement } : null;
}

// Pure: a 'YYYY-MM-DD' that is a real day → itself, else ''.
function realDay(s){
  const d = String(s || '').trim();
  if (!ISO.test(d)) return '';
  const [y, m, dd] = d.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, dd));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === dd ? d : '';
}

// Pure: 'YYYY-MM-DD' ['YYYY-MM-DD'] → '14–16 May 2027' (or one day).
function when(start, end){
  const p = (d) => { const [y, m, dd] = String(d).split('-').map(Number); return { y, m: m - 1, d: dd }; };
  const full = (x) => x.d + ' ' + MONTHS[x.m] + ' ' + x.y;
  const a = p(start), b = p(end || start);
  if (start === (end || start)) return full(a);
  if (a.y === b.y && a.m === b.m) return a.d + '–' + full(b);
  if (a.y === b.y) return a.d + ' ' + MONTHS[a.m] + ' – ' + full(b);
  return full(a) + ' – ' + full(b);
}

// Pure: the model's read of an announcement → the event's fields, or throws a message for the person.
function cleanParse(v, seriesIds){
  v = v && typeof v === 'object' ? v : {};
  const title = String(v.title || '').trim().slice(0, 120);
  if (!title) throw new Error('I couldn’t find a title in the announcement.');
  const startDate = realDay(v.start);
  if (!startDate) throw new Error('I couldn’t find when it is: open the form and set its day (YYYY-MM-DD).');
  const endDate = realDay(v.end) || startDate;
  if (endDate < startDate) throw new Error('It would end before it starts: open the form and fix its days.');
  return {
    title, startDate, endDate,
    place: String(v.place || '').trim().slice(0, 120),
    description: String(v.description || '').trim().slice(0, 2000),
    agenda: String(v.agenda || '').trim().slice(0, 500),
    series: seriesIds.indexOf(String(v.series || '')) >= 0 ? String(v.series) : ''
  };
}

// Pure: the model's read of a thread reply → its agenda, or ''.
function cleanAgenda(v){
  v = v && typeof v === 'object' ? v : {};
  return String(v.agenda || '').trim().slice(0, 500);
}

// Pure: who, of BOLD-internal and above (need: [{ email, slackId }]), is missing from a channel
// (inChannel: Slack user ids) → the missing emails, [] when it's wide enough.
function missingInternals(need, inChannel){
  const have = new Set((inChannel || []).map(String));
  return (need || []).filter((p) => !p || !p.slackId || !have.has(String(p.slackId))).map((p) => (p && p.email) || '').filter(Boolean);
}

// Pure: what its days' invitation is titled: "(Agenda TBC)" while the agenda isn't in.
function eventSummary(e){
  e = e || {};
  return (e.title || '') + (e.agendaTbc ? ' (Agenda TBC)' : '');
}

const SHAPE = '{ "title": "", "start": "YYYY-MM-DD", "end": "YYYY-MM-DD", "place": "", "description": "", "agenda": "", "series": "" }';
const AGENDA_SHAPE = '{ "agenda": "" }';
const todayLondon = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());

module.exports = function eventFromSlack({ db, logger, SITE_URL, slackFetch, slackText, linkedTitle, emailForSlackId, slackAuthInfo,
  pilotState, postInChannel, pilotSlack, access, isFullWrite, rolesEmails, groupOf,
  prompts, sofyaComplete, said, jsonOf, probationStarts, tellStarted }){

  // Its series, as the LLM is given them and as the form's picker offers them: the released ones
  // with editions (the Festival, Collaboration Week…) — a meeting's series takes its days from its invite.
  async function seriesList(){
    const docs = await db.collection('eventSeries').get();
    return docs.docs.filter((d) => { const s = d.data(); return !s.hidden && s.kind === 'editions'; })
      .map((d) => ({ id: d.id, title: String(d.data().title || d.id) }));
  }
  const ask = (messages, max) => sofyaComplete({ max_tokens: max, messages, chat_template_kwargs: { enable_thinking: false }, response_format: { type: 'json_object' } })
    .then((r) => jsonOf(said(r.message)));

  // The announcement, as the lab's LLM reads it → cleanParse's fields. Throws a message for the person.
  async function parseAnnouncement(text){
    const list = await seriesList();
    const system = render(await prompts.get('sofya-event'), {
      answer_shape: SHAPE, today: todayLondon(),
      series: list.length ? list.map((s) => s.id + ': ' + s.title).join('\n') : '(none yet)',
      agenda_mode: false, agenda_shape: '' });
    const v = await ask([{ role: 'system', content: system }, { role: 'user', content: text }], 1200).catch(() => ask([{ role: 'system', content: system }, { role: 'user', content: text }], 1200));
    return cleanParse(v, list.map((s) => s.id));
  }

  // A reply in the event's thread, as the lab's LLM reads its agenda → '' when it has none.
  async function agendaOf(text){
    const system = render(await prompts.get('sofya-event'), {
      answer_shape: '', today: '', series: '', agenda_mode: true, agenda_shape: AGENDA_SHAPE });
    try { return cleanAgenda(await ask([{ role: 'system', content: system }, { role: 'user', content: text }], 400).catch(() => ask([{ role: 'system', content: system }, { role: 'user', content: text }], 400))); }
    catch (err){ logger.warn('Reading the agenda failed', { error: String(err.message) }); return ''; }
  }

  // Whether the announcement's channel is wide enough: every BOLD-internal and above in it
  // (PIs and admins count as BOLD-exec). → { name, missing: [emails] } or { error }.
  async function channelCheck(token, channelId, info){
    const [members, pis, admins, mems, people] = await Promise.all([
      slackFetch(token, 'conversations.members', { channel: channelId, limit: 1000 }),
      rolesEmails('pis'), rolesEmails('admins'), db.collection('members').get(), db.collection('people').get() ]);
    if (!info || !info.ok || !info.channel) return { error: 'I can’t see that channel.' };
    if (!members.ok) return { error: 'I can’t see who’s in that channel.' };
    const byEmail = {};
    people.docs.forEach((d) => { const p = d.data(); if (p.email && p.slackId) byEmail[lower(p.email)] = String(p.slackId); });
    const staff = new Set(pis.concat(admins).map(lower));
    const need = mems.docs.map((d) => { const m = d.data(); return { m, email: lower(m.email || d.id) }; })
      .filter((r) => r.email && (staff.has(r.email) || rank(groupOf(r.m)) >= rank('internal')))
      .map((r) => ({ email: r.email, slackId: byEmail[r.email] || '' }));
    return { name: info.channel.name || '', missing: missingInternals(need, members.members || []) };
  }

  async function sayOnly(token, e, text){
    const res = await slackFetch(token, 'chat.postEphemeral', { channel: e.channel, user: e.user, text, unfurl_links: false });
    if (!res.ok) logger.warn('/event’s reply failed', { error: res.error });
  }

  // A Slack message event: /event in a new message, or a reply in one of its events' threads.
  async function onMessage(token, e){
    if (!e || e.type !== 'message' || e.subtype || e.bot_id || !e.user || !e.channel) return;
    // A reply in one of its events' threads: its agenda, if the reply has one.
    if (e.thread_ts){
      const snap = await db.collection('events').where('slackChannel', '==', e.channel).where('slackThreadTs', '==', e.thread_ts).limit(1).get();
      if (snap.docs.length){
        await agendaReply(token, e, snap.docs[0]).catch((err) => logger.warn('The agenda reply failed', { error: String(err.message) }));
        return;
      }
    }
    const found = detect(e.text);
    if (!found) return;
    const email = await emailForSlackId(e.user);
    if (!email) return sayOnly(token, e, 'Sign in to BOLD.OS once first, so it knows who you are: ' + SITE_URL);
    const st = await pilotState(KEY);
    if (!st.live && st.testers.map(lower).indexOf(lower(email)) < 0)
      return sayOnly(token, e, 'This is in pilot: only its testers use it. Ask a PI or admin to add you as a tester on ' + SITE_URL + 'settings.html#features.');
    if (!st.live && !st.testers.length) return;   // nobody to test it for: nothing happens
    if (!(await access.can(email, 'events', 'edit')))
      return sayOnly(token, e, 'Making events from Slack is for whoever can edit Events (BOLD-internal and above; BOLDiquette › Who can see what).');
    const info = await slackFetch(token, 'conversations.info', { channel: e.channel });
    const channelName = (info.ok && info.channel && info.channel.name) || '';
    if (st.live){
      const check = await channelCheck(token, e.channel, info);
      if (check.error) return sayOnly(token, e, check.error);
      if (check.missing.length)
        return sayOnly(token, e, 'I make events only from a channel that everyone in BOLD-internal and above is in: not everyone is in #' + (check.name || e.channel) + '. Post the announcement somewhere wider.');
    }
    let data;
    try { data = await parseAnnouncement(found.text); }
    catch (err){ return sayOnly(token, e, (err && err.message) || 'I couldn’t read the announcement — try again, or add the event on ' + SITE_URL + 'events.html'); }
    await preview(token, e, email, st, data, channelName).catch((err) => {
      logger.error('The /event preview failed', { error: String(err.message) });
      sayOnly(token, e, 'That didn’t work — try again.').catch(() => {});
    });
  }

  // The preview: a DM with what it read, and the form (a modal) to fix anything and confirm.
  async function preview(token, e, email, st, data, channelName){
    const id = db.collection('eventDrafts').doc().id;
    await db.collection('eventDrafts').doc(id).set({ for: lower(email), slackId: e.user, channel: e.channel, channelName,
      threadTs: e.ts, at: Date.now(), data });
    const s = (await seriesList()).filter((x) => x.id === data.series)[0];
    const text = '📅 I read your announcement' + (st.live ? '' : ' (pilot: only the testers will see the event and its invitation)') + ' as:\n\n' +
      '*' + slackText(data.title) + '*\n' + when(data.startDate, data.endDate) + (data.place ? ' · ' + slackText(data.place) : '') + '\n' +
      'Category: ' + slackText(s ? s.title : 'One-off') + '\n' +
      (data.description ? '“' + slackText(data.description) + '”\n' : '') +
      (data.agenda ? 'Agenda: ' + slackText(data.agenda) + '\n' : 'Agenda: not in the message — its days will be marked “(Agenda TBC)” in the Calendar until it’s in.\n') +
      'Fix anything in the form, and confirm.';
    await pilotSlack(token, KEY, 'Events: an announcement with /event in Slack becomes an event', { emails: [email], text });
    await openForm(token, e.user, id, data, channelName, st.live, '');
  }

  // The form (a modal, DM'd to them): the fields as read, to fix and confirm.
  async function openForm(token, slackId, draftId, data, channelName, live, error){
    const series = await seriesList();
    const picked = series.filter((s) => s.id === data.series)[0];
    const blocks = [
      { type: 'context', elements: [{ type: 'mrkdwn', text: (error ? '⚠️ ' + slackText(error) + '\n' : '') + 'From your announcement in #' + slackText(channelName || '') + ': fix anything, and confirm.' }] },
      { type: 'input', block_id: 'title', label: { type: 'plain_text', text: 'Title' },
        element: { type: 'plain_text_input', action_id: 'v', max_length: 120, initial_value: (data.title || '').slice(0, 120) } },
      { type: 'input', block_id: 'start', label: { type: 'plain_text', text: 'Starts' },
        element: { type: 'plain_text_input', action_id: 'v', max_length: 10, initial_value: data.startDate || '', placeholder: { type: 'plain_text', text: 'YYYY-MM-DD' } },
        hint: { type: 'plain_text', text: 'YYYY-MM-DD — when the message gave no year, I took the next coming day.' } },
      { type: 'input', block_id: 'end', optional: true, label: { type: 'plain_text', text: 'Ends' },
        element: { type: 'plain_text_input', action_id: 'v', max_length: 10, initial_value: data.endDate && data.endDate !== data.startDate ? data.endDate : '', placeholder: { type: 'plain_text', text: 'the day it starts, when it’s a day' } },
        hint: { type: 'plain_text', text: 'YYYY-MM-DD' } },
      { type: 'input', block_id: 'place', optional: true, label: { type: 'plain_text', text: 'Place' },
        element: { type: 'plain_text_input', action_id: 'v', max_length: 120, initial_value: data.place || '' } },
      { type: 'input', block_id: 'series', label: { type: 'plain_text', text: 'Category' },
        element: { type: 'static_select', action_id: 'v', placeholder: { type: 'plain_text', text: 'One-off' },
          options: [{ text: { type: 'plain_text', text: 'One-off (no series)' }, value: '' }].concat(series.map((s) => ({ text: { type: 'plain_text', text: s.title.slice(0, 75) }, value: s.id }))),
          initial_option: { text: { type: 'plain_text', text: (picked ? picked.title : 'One-off (no series)').slice(0, 75) }, value: data.series || '' } } },
      { type: 'input', block_id: 'description', optional: true, label: { type: 'plain_text', text: 'Description' },
        element: { type: 'plain_text_input', action_id: 'v', multiline: true, max_length: 2000, initial_value: data.description || '' } },
      { type: 'input', block_id: 'agenda', optional: true, label: { type: 'plain_text', text: 'Agenda' },
        element: { type: 'plain_text_input', action_id: 'v', max_length: 500, initial_value: data.agenda || '', placeholder: { type: 'plain_text', text: 'its details, or a link to it' } },
        hint: { type: 'plain_text', text: 'While it’s empty, its days are marked “(Agenda TBC)” in the Calendar.' } },
      { type: 'context', elements: [{ type: 'mrkdwn', text: 'Confirm adds it to Events and the Calendar: an all-day invitation for its days to ' +
        (live ? 'BOLD-internal and above' : 'the testers, while it’s in pilot') + ', and a reply in the thread with its link.' }] }
    ];
    const res = await slackFetch(token, 'views.open', { user_id: slackId, view: {
      type: 'modal', callback_id: CALLBACK,
      title: { type: 'plain_text', text: (data.title || 'New event').slice(0, 80) },
      submit: { type: 'plain_text', text: 'Add it' }, close: { type: 'plain_text', text: 'Cancel' },
      private_metadata: draftId, blocks } });
    if (!res.ok) logger.warn('Opening the /event form failed', { error: res.error, details: res.response_metadata });
  }

  // The form submitted: the event, as the page would add it; a day that isn't a day, the form again.
  async function handleView(token, payload){
    const view = payload.view || {};
    const draftId = String(view.private_metadata || '');
    if (!/^[A-Za-z0-9]{10,40}$/.test(draftId)) return;
    const draftRef = db.collection('eventDrafts').doc(draftId);
    const snap = await draftRef.get();
    if (!snap.exists) return;
    const draft = snap.data();
    const email = await emailForSlackId((payload.user || {}).id);
    if (!email || lower(email) !== draft.for) return;
    const val = (block) => { const b = ((view.state || {}).values || {})[block]; const a = b && b.v; return a ? String(a.value).trim() : ''; };
    const data = Object.assign({}, draft.data);
    data.title = val('title').slice(0, 120);
    data.startDate = realDay(val('start'));
    data.endDate = realDay(val('end')) || data.startDate;
    data.place = val('place').slice(0, 120);
    data.description = val('description').slice(0, 2000);
    data.agenda = val('agenda').slice(0, 500);
    const ids = (await seriesList()).map((s) => s.id);
    data.series = ids.indexOf(val('series')) >= 0 ? val('series') : '';
    if (!data.title) return openForm(token, (payload.user || {}).id, draftId, data, draft.channelName, draft.live, 'Give the event a title.');
    if (!data.startDate) return openForm(token, (payload.user || {}).id, draftId, data, draft.channelName, draft.live, 'Set the day it starts (YYYY-MM-DD).');
    if (data.endDate < data.startDate) return openForm(token, (payload.user || {}).id, draftId, data, draft.channelName, draft.live, 'It ends before it starts.');
    try {
      await create(token, draft, email, data);
    } catch (err) {
      logger.warn('The event wasn’t made', { error: String((err && err.message) || err) });
      return openForm(token, (payload.user || {}).id, draftId, data, draft.channelName, draft.live, (err && err.message) || 'That didn’t work — try again.');
    }
    await draftRef.delete().catch(() => {});
  }

  async function threadLink(token, channelId, ts){
    const auth = await slackAuthInfo(token).catch(() => null);
    return auth && auth.url ? auth.url + '/archives/' + channelId + '/p' + String(ts || '').replace('.', '') : '';
  }

  // The event, made: released, on probation as anything on a list (in pilot, a test: no probation,
  // and only its testers see it or get its invitation).
  async function create(token, draft, email, data){
    const st = await pilotState(KEY);
    const pilot = !st.live;
    const series = data.series ? ((await db.collection('eventSeries').doc(data.series).get()).data() || null) : null;
    if (data.series && (!series || series.hidden)) data.series = '';
    let slug = data.series ? data.series + '-' + data.startDate : (lists.slugify(data.title) || 'event');
    const now = Date.now();
    const value = {
      slug, title: data.title, startDate: data.startDate, endDate: data.endDate, place: data.place,
      description: data.description, series: data.series || '', hidden: false,
      visibleTo: (series && series.visibleTo) || 'internal', inviteGroup: 'internal',
      agenda: data.agenda, agendaTbc: !data.agenda,
      slackChannel: draft.channel, slackThreadTs: draft.threadTs, slackThread: await threadLink(token, draft.channel, draft.threadTs),
      createdAt: now, createdBy: lower(email), updatedAt: now, updatedBy: lower(email)
    };
    if (pilot) Object.assign(value, { pilot: true, pilotTesters: st.testers.map(lower) });
    else Object.assign(value, { probation: probationStarts(now, (await nameOf(email)) || email.split('@')[0]) });
    if ((await db.collection('events').doc(slug).get()).exists){
      if (data.series) throw new Error('There’s already an edition starting that day: open it on ' + SITE_URL + 'events.html');
      for (let n = 2; ; n++){
        const s2 = slug + '-' + n;
        if (!(await db.collection('events').doc(s2).get()).exists){ slug = s2; break; }
        if (n > 50) throw new Error('Too many events with that title.');
      }
    }
    value.slug = slug;
    await db.collection('events').doc(slug).set(value);
    if (!pilot) await tellStarted('events', slug, value).catch((err) => logger.warn('Telling of the new event failed', { error: String(err.message) }));
    const url = SITE_URL + 'event.html?event=' + encodeURIComponent(slug);
    const text = '📅 *' + slackText(data.title) + '* is on BOLD.OS: ' + linkedTitle(url, url) + ' — register there.' +
      (pilot ? '' : ' It’s in the calendars of BOLD-internal and above.') +
      (data.agenda ? '' : ' Its days are marked “(Agenda TBC)” until its agenda is in.');
    await postInChannel(token, KEY, draft.channel, draft.channelName, { text, thread_ts: draft.threadTs, unfurl_links: false });
  }

  // A reply in the event's thread, while its agenda isn't in: the agenda, if the reply has one.
  async function agendaReply(token, e, doc){
    const x = doc.data();
    if (!x.agendaTbc) return;
    const email = await emailForSlackId(e.user);
    if (!email) return;
    if (!(lower(email) === lower(x.createdBy) || (await isFullWrite(email)))) return;
    const agenda = await agendaOf(String(e.text || ''));
    if (!agenda) return;
    await doc.ref.update({ agenda, agendaTbc: false, updatedAt: Date.now(), updatedBy: lower(email) });
    const info = await slackFetch(token, 'conversations.info', { channel: e.channel });
    const url = SITE_URL + 'event.html?event=' + encodeURIComponent(doc.id);
    await postInChannel(token, KEY, e.channel, (info.ok && info.channel && info.channel.name) || e.channel,
      { text: '📝 The agenda is on *' + slackText(x.title || doc.id) + '* now: ' + linkedTitle(url, url) + '. Its Calendar invitation is updated.', thread_ts: e.thread_ts, unfurl_links: false });
  }

  async function nameOf(email){
    const p = (await db.collection('people').where('email', '==', lower(email)).limit(1).get()).docs[0];
    return (p && p.data().name) || '';
  }

  return { onMessage, handleView, _internal: { parseAnnouncement, agendaOf, channelCheck } };
};
module.exports.KEY = KEY;
module.exports.CALLBACK = CALLBACK;
module.exports.detect = detect;
module.exports.realDay = realDay;
module.exports.when = when;
module.exports.cleanParse = cleanParse;
module.exports.cleanAgenda = cleanAgenda;
module.exports.missingInternals = missingInternals;
module.exports.eventSummary = eventSummary;
