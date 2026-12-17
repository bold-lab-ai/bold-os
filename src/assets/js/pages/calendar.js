(function(){
  // The masthead, gate and sidebar are bold.js's; this page shows everything on
  // BOLD.OS with a date or a time:
  // - events: the released events/{slug} (events-common.js), by their dates;
  // - project meetings: projectWorkspaces (see projectWorkspace in functions/index.js)
  //   in Google Calendar (an eventId), of projects that aren't completed, with Join and Leave;
  // - supervision meetings: studies/{email} (see exports.studies) in Google Calendar;
  // - recurring events every few weeks: the released ones (eventSeries of kind 'meeting';
  //   functions/series.js, series.html), joined from their card when they're opt-in;
  // - meetings set up with /meeting in Slack or + Add meeting (meeting-new.html): oneOffMeetings,
  //   to their guests alone; once or every 1–4 weeks, changed and cancelled here by whoever set them up, PIs and admins
  //   (the `meeting` callable). calendar.html?meeting=<id> opens one's card.
  // Events and recurring events not released yet show, greyed and marked Hidden, to whoever
  // sees them on Events (PIs and admins, their organisers, whoever added them): the same
  // queries as lists.js. A hidden recurring event has no Google Calendar event yet.
  // A Week grid (a dated week, events across the top; the default) or a List
  // (upcoming events, then the meetings by weekday), filtered by kind; both choices kept in localStorage.
  // Clicking a meeting opens a card to join it: a project's at once (projectWorkspace
  // join), a student's by asking them (studyRequest, approved on their Studies tab).
  // A paused meeting (pausedAt: cancelled in Google Calendar, the time kept) shows
  // greyed out; whoever is in it can Pause or Resume it from its card.
  if (!BOLD.getAuth()) return;

  var el = function(id){ return document.getElementById(id); };
  var esc = BOLD.escapeHtml;
  var E = window.BoldEvents;
  var db = null, me = null, busy = {}, msgs = {}, unsubs = [], slackIds = {}, seenProjects = false;
  var asked = {}, pop = null; // asked: student email → my open request's id; pop: the open card { key, x, y }
  var data = { project: null, study: null, event: null, series: null, meeting: null };
  var VIEW_KEY = 'boldCalendar:view', KIND_KEY = 'boldCalendar:kind', view = 'week', kind = 'all';
  var weekOffset = 0, geom = null, drag = null, noClick = false;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){}

  var KIND_LABELS = { event: 'Event', project: 'Project', study: 'Supervision', series: 'Recurring', meeting: 'Meeting' };
  var GROUP_LABELS = { planned: 'Approved', ongoing: 'Ongoing', submission: 'In submission' };
  function kindBadge(k){ return '<span class="type-badge cal-' + k + '">' + KIND_LABELS[k] + '</span>'; }
  // The Projects page's badge: Ongoing and In submission in the accent, Planned plain.
  function groupBadge(w){ return GROUP_LABELS[w.group] ? '<span class="badge' + (w.group !== 'planned' ? ' badge-stage' : '') + '">' + GROUP_LABELS[w.group] + '</span>' : ''; }

  function isMe(email){ return !!(me && me.email && String(email).toLowerCase() === me.email.toLowerCase()); }
  function shown(k){ return kind === 'all' || kind === k; }

  // Every recurring meeting, projects' and students', as one shape:
  // { kind, id, title, href, meeting, mine, paused, meetUrl, people, w (a project's workspace) }.
  function meetings(all){
    var out = [];
    if (all || shown('project')) (data.project || []).forEach(function(w){
      if (!w.meeting || !(w.eventId || w.hasEvent || w.pausedAt) || w.group === 'completed') return;
      out.push({ kind: 'project', id: w.cardId, title: w.title || 'Untitled', href: w.titleOnly ? '' : projectUrl(w), meeting: w.meeting,
        mine: (w.members || []).some(isMe), paused: !!w.pausedAt, start: w.eventStart || '', meetUrl: w.meetUrl, moved: w.meetingMoved || {},
        // Its submitter and authors (its people but those who joined), PIs and admins; the server checks.
        canEdit: BOLD.isFullWrite() || (!w.titleOnly && (w.members || []).some(isMe) && !(w.joined || []).some(isMe)),
        people: w.memberCount != null ? w.memberCount : (w.members || []).length, w: w });
    });
    if (all || shown('study')) (data.study || []).forEach(function(s){
      if (!s.meeting || !(s.eventId || s.pausedAt)) return;
      var mine = isMe(s.email) || (s.people || []).some(function(p){ return isMe(p.email); });
      var id = slackIds[s.email];
      out.push({ kind: 'study', id: s.email, meeting: s.meeting, mine: mine, paused: !!s.pausedAt, start: s.eventStart || '', meetUrl: s.meetUrl, people: (s.people || []).length + 1,
        moved: s.meetingMoved || {}, canEdit: mine || BOLD.isFullWrite(),
        first: String(s.name || s.email).split(' ')[0],
        title: (s.name || s.email) + ' · ' + (s.degree === 'Master student' ? 'Master' : 'PhD') + ' supervision',
        href: isMe(s.email) ? 'profile.html#studies' : id ? 'person.html?id=' + encodeURIComponent(id) : '' });
    });
    if (all || shown('series')) (data.series || []).forEach(function(x){
      // `ownInvite`: it has an invite of its own, not BOLD.OS's (the group meetings).
      if (!x.meeting || !(x.eventId || x.pausedAt || x.hidden || x.ownInvite)) return;
      out.push({ kind: 'series', id: x.id, title: x.title, href: 'series.html?series=' + encodeURIComponent(x.id), meeting: x.meeting,
        mine: (x.guests || []).some(isMe), paused: !!x.pausedAt, hidden: !!x.hidden, start: x.eventStart || '', meetUrl: x.meetUrl || (x.ownInvite && x.meeting.link) || '', people: (x.guests || []).length, x: x,
        moved: x.meetingMoved || {}, canEdit: (x.organisers || []).some(isMe) || BOLD.isFullWrite() });
    });
    // Yours from /meeting or + Add meeting (its guests read it); once: ends on its day (meeting.until).
    if (all || shown('meeting')) (data.meeting || []).forEach(function(x){
      if (!x.meeting || !x.eventId || x.error) return;
      out.push({ kind: 'meeting', id: x.id, title: x.title, href: '', meeting: x.meeting, once: !x.every, mine: true, paused: false, start: x.eventStart || '',
        meetUrl: x.meetUrl || '', people: x.invited || (x.guests || []).length, moved: {}, x: x,
        // Whoever set it up, PIs and admins, until it's over; the server checks.
        canEdit: (isMe(x.by && x.by.email) || BOLD.isFullWrite()) && !!(x.every || x.start + x.minutes * 60000 > Date.now()) });
    });
    return out;
  }
  // When it meets: a one-off's date, else its weekday and how often.
  // Where the reader is (occText, meetingTextLocal), with London's beside it when it's another.
  function whenOf(m){ return m.once ? occText(m.start, m.meeting.time, m.meeting.minutes) : meetingTextLocal(m.meeting); }
  function events(){ return shown('event') ? (data.event || []) : []; }
  function eventUrl(x){ return x.page || 'event.html?event=' + encodeURIComponent(x.slug); }
  // A one-day event with a start time (a group meeting): a block at its hour, not an all-day chip.
  function timed(x){ return /^\d\d:\d\d$/.test(x.startTime || '') && (!x.endDate || x.endDate === x.startDate); }
  function evMinutes(x){ return +x.durationMinutes || 60; }

  function projectUrl(w){
    return 'project.html#id=' + encodeURIComponent(w.cardId) + (w.boardId ? '&board=' + encodeURIComponent(w.boardId) : '');
  }
  function titleHtml(m, cls){
    return m.href ? '<a class="' + cls + '" href="' + esc(m.href) + '">' + esc(m.title) + '</a>' : '<span class="' + cls + '">' + esc(m.title) + '</span>';
  }

  // Meeting times are in the reader's timezone (their Slack profile's), once it's known.
  BOLD.onTimeZone(function(){ render(); });
  // Meetings are kept, and changed, in London time; the week and the cards show them where the reader is
  // (local-time.js). here: a London date and time → theirs; london: theirs → London's. In London, unchanged.
  var LT = window.BoldLocalTime;
  function zoned(){ return !!LT && BOLD.timeZone() !== LT.LONDON; }
  function here(date, time){
    if (!zoned() || !/^\d\d:\d\d$/.test(time || '')) return { date: date, time: time };
    var x = LT.fromLondon(date, time, BOLD.timeZone());
    return { date: x.date, time: x.time };
  }
  function london(date, time){
    if (!zoned()) return { date: date, time: time };
    var x = LT.toLondon(date, time, BOLD.timeZone());
    return { date: x.date, time: x.time };
  }
  // Whether the reader's clock reads another time than London's now: then times say whose they are.
  function away(){ return zoned() && LT.at(BOLD.timeZone(), Date.now()).time !== LT.at(LT.LONDON, Date.now()).time; }
  // "Mon 30 Nov, 09:00–10:00", where the reader is: with London's beside it when it's another.
  function occText(date, time, mins){
    var h = here(date, time);
    if (h.date === date && h.time === time) return dayText(date) + ', ' + time + (mins ? '–' + endOf(time, mins) : '');
    return dayText(h.date) + ', ' + h.time + (mins ? '–' + endOf(h.time, mins) : '') + ' your time (' + (h.date !== date ? dayText(date) + ', ' : '') + time + ' London)';
  }
  function render(){
    // Not while a meeting is being dragged (live data would redraw the block from under the pointer): after.
    if (drag && drag.on) { drag.redraw = true; return; }
    if (data.project === null && data.study === null && data.event === null) return;
    openAsked();
    var ms = meetings(), evs = events();
    if (view === 'list' && !ms.length && !evs.filter(function(x){ return !E.isPast(x); }).length) {
      el('meetMsg').textContent = 'Nothing coming up.';
      el('meetMsg').hidden = false; el('meetings').hidden = true;
      return;
    }
    el('meetings').innerHTML = view === 'week' ? weekHtml(ms, evs) : listHtml(ms, evs);
    el('meetings').hidden = false; el('meetMsg').hidden = true;
    renderPop();
  }

  // The card for one meeting, by the block or button that opened it.
  function keyOf(m){ return m.kind + ':' + m.id; }
  function pausedBadge(m){ return m.hidden ? '<span class="badge">Hidden</span>' : m.paused ? '<span class="badge">Paused</span>' : ''; }
  function greyed(m){ return m.paused || m.hidden; }
  // A meeting on its own link (not a Google Meet BOLD.OS made).
  function ownBadge(m){ return m.meeting.link ? '<span class="badge badge-own">Own link</span>' : ''; }
  function renderPop(){
    var box = el('calPop');
    var m = pop && meetings(true).filter(function(x){ return keyOf(x) === pop.key; })[0];
    if (!m) { box.hidden = true; box.innerHTML = ''; return; }
    var meta = [esc(whenOf(m)), m.people + (m.people === 1 ? ' person' : ' people')];
    if (m.mine && m.meetUrl) meta.push('<a href="' + esc(m.meetUrl) + '" target="_blank" rel="noopener">' + meetLabel(m.meeting) + '</a>');
    var o = pop.orig ? occIn(m, addDays(pop.orig, -62), addDays(pop.orig, 62)).filter(function(x){ return x.orig === pop.orig; })[0] : null;
    var html = '<button type="button" class="cal-pop-close" aria-label="Close">&times;</button>' +
      '<div class="proj-badges">' + kindBadge(m.kind) + (m.w ? groupBadge(m.w) : '') + pausedBadge(m) + ownBadge(m) + '</div>' +
      titleHtml(m, 'proj-title') + '<span class="proj-meta">' + meta.join(' \u00b7 ') + '</span>';
    // This date of it (a block of the week), moved or not; and changing it, for whoever may.
    if (o && !m.once) html += '<p class="cal-pop-when">This occurrence: ' + esc(occText(o.date, o.time, o.minutes)) +
      (o.cancelled ? ' <span class="badge">Cancelled</span>' : o.moved ? ' <span class="badge">Moved</span> <span class="cal-pop-from">from ' + esc(occText(o.orig, m.meeting.time)) + '</span>' : '') + '</p>';
    if (m.canEdit && !m.paused && !(m.hidden && pop.orig)) {
      var off = busy[keyOf(m)] ? ' disabled' : '', one = o && m.start;
      html += pop.edit ? editHtml(m, o)
        : m.kind === 'meeting' ? '<div class="cal-e-act"><button type="button" class="btn-text cal-change"' + off + '>Edit meeting</button>' +
          '<button type="button" class="btn-text cal-cancel-all"' + off + '>Cancel meeting</button></div>'
        : one && o.cancelled ? '<div class="cal-e-act"><button type="button" class="btn-text cal-restore"' + off + '>Restore occurrence</button></div>'
        : '<div class="cal-e-act">' + (one ? '<button type="button" class="btn-text cal-change"' + off + '>Edit occurrence</button>' +
            '<button type="button" class="btn-text cal-cancel-one"' + off + '>Cancel occurrence</button>'
          : '<button type="button" class="btn-text cal-change"' + off + '>Edit all occurrences</button>') + '</div>';
    }
    if (m.mine && m.kind !== 'meeting') html += '<p class="cal-pop-note">' + (m.paused ? 'Paused: its upcoming dates are off Google Calendar until it’s resumed.' : '') +
      ' <button type="button" class="btn-text cal-pause" data-action="' + (m.paused ? 'resume' : 'pause') + '"' + (busy[keyOf(m)] ? ' disabled' : '') + '>' + (m.paused ? 'Resume' : 'Pause the meeting') + '</button></p>';
    if (m.kind === 'project') html += '<div class="cal-pop-act">' + joinHtml(m.w) + '</div>';
    else if (m.kind === 'series' && m.hidden) html += '<p class="cal-pop-note">Not released yet: nobody is invited until an organiser releases it.</p>';
    else if (m.kind === 'series') html += m.x.invite && m.x.invite.mode === 'join'
      ? '<div class="cal-pop-act"><button type="button" class="join-btn cal-series" data-action="' + ((m.x.joined || []).some(isMe) ? 'leave' : 'join') + '"' + (busy[keyOf(m)] ? ' disabled' : '') + '>' +
        ((m.x.joined || []).some(isMe) ? 'Leave' : 'Join') + '</button></div>'
      : '<p class="cal-pop-note">' + (m.mine ? 'You’re invited.' : 'Invited: its group and its organisers.') + '</p>';
    else if (m.kind === 'meeting') html += '<p class="cal-pop-note">Set up by ' + esc((m.x.by && m.x.by.name) || 'someone') + BOLD.agents.tagHtml(m.x) + ' for ' +
      (m.x.channelName ? '#' + esc(m.x.channelName) : 'a Slack conversation') + '.' + (m.canEdit ? '' : ' They, PIs and admins can change it.') + '</p>';
    else if (isMe(m.id)) html += '<p class="cal-pop-note">Your supervision meeting. <a href="profile.html#studies">Edit it</a>.</p>';
    else if (m.mine) html += '<p class="cal-pop-note">You’re in this meeting.</p>';
    else if (asked[m.id]) html += '<p class="cal-pop-note">You asked to join. <button type="button" class="btn-text cal-withdraw"' + (busy[m.id] ? ' disabled' : '') + '>Withdraw</button></p>';
    else html += '<label class="cal-pop-label" data-draft-scope="study-ask:' + esc(m.id) + '">Ask ' + esc(m.first) + ' to add you to the people involved in their studies: their meeting and Slack channel' +
        '<textarea class="cal-ask-note" rows="2" maxlength="1000" placeholder="A note (optional)"></textarea></label>' +
      '<div class="cal-pop-act"><button type="button" class="join-btn cal-ask"' + (busy[m.id] ? ' disabled' : '') + '>Ask to join</button></div>';
    if (msgs[keyOf(m)]) html += '<p class="join-msg cal-pop-msg" role="status">' + msgs[keyOf(m)] + '</p>';
    if (m.kind === 'study' && msgs[m.id]) html += '<p class="join-msg cal-pop-msg" role="status">' + msgs[m.id] + '</p>';
    var note = box.querySelector('.cal-ask-note'), typed = note ? note.value : '';
    readEdit();
    box.innerHTML = html; box.hidden = false;
    if (typed && box.querySelector('.cal-ask-note')) box.querySelector('.cal-ask-note').value = typed;
    placePop();
  }
  // Changing a meeting's time (moveMeeting in functions/index.js): this date only (a block of the week: moved,
  // the rest staying; functions/meeting-moves.js) or every date. Dragging a block opens it with where it was dropped.
  // Saving is the go-ahead: Google emails its guests the new time.
  function editHtml(m, o){
    var e = pop.edit, k = keyOf(m), off = busy[k] ? ' disabled' : '', lens = [];
    for (var n = 15; n <= 240; n += 15) lens.push(n);
    if (lens.indexOf(+e.minutes) < 0) lens.push(+e.minutes);
    var once = e.scope === 'once' && o;
    var own = m.kind === 'meeting';   // once, or every date: no choice between them; and its title
    var scopes = own ? '<div class="cal-e-row"><input type="text" class="cal-e-title" maxlength="200" aria-label="Title" value="' + esc(e.title) + '"' + off + '></div>' : o && m.start ? '<div class="cal-scope" role="radiogroup" aria-label="Which occurrences">' +
      '<label><input type="radio" name="calScope" value="once"' + (once ? ' checked' : '') + off + '> This occurrence (' + esc(dayText(o.orig)) + ')</label>' +
      '<label><input type="radio" name="calScope" value="series"' + (once ? '' : ' checked') + off + '> All occurrences</label></div>' : '';
    var when = once ? '<input type="date" class="cal-e-date" value="' + esc(e.date) + '" aria-label="Day"' + off + '>'
      : '<select class="cal-e-day" aria-label="Day"' + off + '>' + MEETING_DAYS.map(function(d){ return '<option value="' + d[0] + '"' + (d[0] === e.day ? ' selected' : '') + '>' + d[1] + 's</option>'; }).join('') + '</select>';
    var moves = Object.keys(m.moved || {}).length;
    return '<div class="cal-edit">' + scopes + '<div class="cal-e-row">' + when +
      '<input type="time" class="cal-e-time" step="900" value="' + esc(e.time) + '" aria-label="Time"' + off + '>' +
      '<select class="cal-e-min" aria-label="How long"' + off + '>' + lens.map(function(n){ return '<option value="' + n + '"' + (n === +e.minutes ? ' selected' : '') + '>' + (n < 60 ? n + ' min' : n % 60 ? Math.floor(n / 60) + ' h ' + (n % 60) : n / 60 + (n === 60 ? ' hour' : ' hours')) + '</option>'; }).join('') + '</select></div>' +
      (away() ? '<p class="cal-pop-note">The day and time here are London\u2019s.</p>' : '') +
      '<p class="cal-pop-note">' + (own ? (once ? '' : 'All occurrences change.') : once ? 'Only this occurrence changes.' : 'All occurrences change' + (moves ? '; the ' + (moves === 1 ? 'one' : moves) + ' moved or cancelled on ' + (moves === 1 ? 'its' : 'their') + ' own ' + (moves === 1 ? 'goes' : 'go') + ' back to the new time' : '') + '.') +
      ' Google emails its ' + (m.people === 1 ? 'guest' : m.people + ' guests') + ' the new time.</p>' +
      '<div class="cal-e-act"><button type="button" class="join-btn cal-e-save"' + off + '>' + (busy[k] ? 'Saving…' : 'Save') + '</button>' +
      '<button type="button" class="btn-text cal-e-cancel"' + off + '>Cancel</button>' +
      (once && o.moved ? '<button type="button" class="btn-text cal-e-back"' + off + '>Move it back to ' + esc(dayText(o.orig) + ', ' + m.meeting.time) + '</button>' : '') + '</div></div>';
  }
  function readEdit(){
    var box = el('calPop');
    if (!pop || !pop.edit || !box.querySelector('.cal-edit')) return;
    var v = function(c){ var i = box.querySelector(c); return i ? i.value : null; };
    var sc = box.querySelector('input[name=calScope]:checked');
    if (sc) pop.edit.scope = sc.value;
    if (v('.cal-e-title') !== null) pop.edit.title = v('.cal-e-title');
    if (v('.cal-e-date')) pop.edit.date = v('.cal-e-date');
    if (v('.cal-e-day')) pop.edit.day = v('.cal-e-day');
    if (v('.cal-e-time')) pop.edit.time = v('.cal-e-time');
    if (v('.cal-e-min')) pop.edit.minutes = +v('.cal-e-min');
  }
  function weekdayOf(isoDay){ return MEETING_DAYS[(new Date(isoDay + 'T12:00:00Z').getUTCDay() + 6) % 7][0]; }
  function startEdit(m, edit){
    var o = pop.orig ? occIn(m, addDays(pop.orig, -62), addDays(pop.orig, 62)).filter(function(x){ return x.orig === pop.orig; })[0] : null;
    pop.edit = edit || (o && m.start ? { scope: 'once', date: o.date, time: o.time, minutes: o.minutes, day: weekdayOf(o.date) }
      : { scope: 'series', date: '', time: m.meeting.time, minutes: m.meeting.minutes, day: m.meeting.day });
    if (m.kind === 'meeting') { pop.edit.title = m.title; if (!m.once) pop.edit.scope = 'series'; }
    msgs[keyOf(m)] = '';
    render();
  }
  // back: this occurrence back at its own time (or restored, if cancelled); cancel: this occurrence cancelled.
  function saveEdit(m, back, cancel){
    readEdit();
    if (m.kind === 'meeting') { saveMeeting(m); return; }
    var e = pop.edit || { scope: 'once' }, k = keyOf(m), orig = pop.orig, once = (e.scope === 'once' || back || cancel) && orig;
    if (!back && !cancel && (!/^\d\d:\d\d$/.test(e.time || '') || (once && !/^\d{4}-\d{2}-\d{2}$/.test(e.date || '')))) { msgs[k] = 'Choose a day and a time.'; renderPop(); return; }
    var payload = { kind: m.kind, id: m.id, board: m.w ? (m.w.boardId || null) : null, scope: once ? 'once' : 'series' };
    if (once) { payload.date = orig; payload.to = cancel ? { cancelled: true } : back ? { date: orig, time: m.meeting.time, minutes: m.meeting.minutes } : { date: e.date, time: e.time, minutes: +e.minutes }; }
    else payload.to = { day: e.day, time: e.time, minutes: +e.minutes };
    busy[k] = true; msgs[k] = ''; render();
    var call;
    try { call = firebase.app().functions('europe-west2').httpsCallable('moveMeeting')(payload); } catch (err){ call = Promise.reject(err); }
    call.then(function(r){
      var d = (r && r.data) || {};
      busy[k] = false;
      if (pop && pop.key === k) {
        pop.edit = null;
        // The date moved: its card follows it (same date of the series, another day of the week maybe).
        if (!once) pop.orig = null;
      }
      msgs[k] = d.error ? 'Saved on BOLD.OS, but Google Calendar said: ' + esc(d.error)
        : (cancel ? 'Occurrence cancelled' : back ? 'Occurrence restored' : once ? 'Occurrence moved' : 'All occurrences changed') + ': Google emails its guests.';
      render();
    }).catch(function(err){
      console.error('[BOLD Lab] changing the meeting failed', err);
      busy[k] = false; msgs[k] = esc((err && err.message) || 'That didn’t work — try again.'); render();
    });
  }
  // One from /meeting or + Add meeting: its title, day, time and length, or cancelled (the `meeting` callable).
  function emails(m){ return 'Google emails its ' + (m.people === 1 ? 'guest' : m.people + ' guests'); }
  function saveMeeting(m){
    var e = pop.edit, k = keyOf(m), keep = pop, mt = m.meeting;
    if (!String(e.title || '').trim()) { msgs[k] = 'Give it a title.'; renderPop(); return; }
    if (!/^\d\d:\d\d$/.test(e.time || '') || (m.once && !/^\d{4}-\d{2}-\d{2}$/.test(e.date || ''))) { msgs[k] = 'Choose a day and a time.'; renderPop(); return; }
    var payload = { action: 'update', id: m.id, title: e.title.trim(), time: e.time, minutes: +e.minutes };
    if (m.once) payload.date = e.date; else payload.day = e.day;
    if (e.time === mt.time && +e.minutes === +mt.minutes && (m.once ? e.date === m.start : e.day === mt.day)) { sendMeeting(m, payload); return; }
    BOLD.confirmAlways({ title: 'Change “' + m.title + '”?', go: 'Change', effects: ['Move it in everyone’s Google Calendar: ' + emails(m) + ' the new time'] })
      .then(function(ok){ if (ok) { pop = keep; sendMeeting(m, payload); } });
  }
  function cancelMeeting(m){
    var keep = pop;
    BOLD.confirmAlways({ title: 'Cancel “' + m.title + '”?', go: 'Cancel meeting', no: 'Keep it', effects: ['Cancel ' + (m.once ? 'it' : 'all its occurrences') + ' in everyone’s Google Calendar: ' + emails(m)] })
      .then(function(ok){ if (ok) { pop = keep; sendMeeting(m, { action: 'cancel', id: m.id }); } });
  }
  function sendMeeting(m, payload){
    var k = keyOf(m), call;
    busy[k] = true; msgs[k] = ''; render();
    try { call = firebase.app().functions('europe-west2').httpsCallable('meeting')(payload); } catch (err){ call = Promise.reject(err); }
    call.then(function(r){
      busy[k] = false;
      if (pop && pop.key === k) { pop.edit = null; pop.orig = m.once && payload.date ? payload.date : null; }
      msgs[k] = 'Saved' + (r && r.data && r.data.emailed ? ': ' + emails(m) : '') + '.';
      render();
    }).catch(function(err){
      console.error('[BOLD Lab] changing the meeting failed', err);
      busy[k] = false; msgs[k] = esc((err && err.message) || 'That didn’t work — try again.'); render();
    });
  }
  // calendar.html?meeting=<id>: its week, with its card open, once it's loaded.
  var asking = new URLSearchParams(location.search).get('meeting');
  function openAsked(){
    if (!asking || !data.meeting) return;
    var m = meetings(true).filter(function(x){ return x.kind === 'meeting' && x.id === asking; })[0];
    asking = null;
    if (!m) return;
    var today = iso(new Date()), o = m.once ? null : occIn(m, today, addDays(today, 62))[0], day = o ? o.orig : m.start;
    view = 'week'; kind = 'all'; press('.view-btn[data-view]', 'data-view', view); press('.kind-btn', 'data-kind', kind);
    weekOffset = Math.floor(Math.round((Date.parse(here(day, m.meeting.time).date) - Date.parse(iso(monday(0)))) / 86400000) / 7);
    pop = { key: keyOf(m), orig: day, rect: el('meetings').getBoundingClientRect() };
  }
  // In the window (position:fixed): under its meeting, or above it when there's no room
  // below, and never past an edge. Found again by its key, as a redraw replaces the block.
  function placePop(){
    var box = el('calPop');
    if (!pop || box.hidden) return;
    var sel = '[data-key="' + pop.key.replace(/["\\]/g, '\\$&') + '"]';
    var a = el('meetings').querySelector('.week-ghost.is-pending') || (pop.orig && el('meetings').querySelector(sel + '[data-orig="' + pop.orig + '"]')) || el('meetings').querySelector(sel);
    var r = a ? a.getBoundingClientRect() : pop.rect;
    pop.rect = r;
    var vw = document.documentElement.clientWidth, vh = window.innerHeight, w = box.offsetWidth, h = box.offsetHeight, gap = 6, pad = 12;
    var top = r.bottom + gap;
    if (top + h > vh - pad && r.top - gap - h >= pad) top = r.top - gap - h;
    box.style.left = Math.max(pad, Math.min(r.left, vw - w - pad)) + 'px';
    box.style.top = Math.max(pad, Math.min(top, vh - h - pad)) + 'px';
  }
  function openPop(key, anchor){
    pop = { key: key, orig: anchor.getAttribute('data-orig') || null, rect: anchor.getBoundingClientRect() };
    renderPop();
  }
  window.addEventListener('scroll', placePop, { passive: true });
  window.addEventListener('resize', placePop);
  function closePop(){ var moving = pop && pop.edit; pop = null; if (moving) render(); else renderPop(); }

  function listHtml(ms, evs){
    var html = '';
    var coming = evs.filter(function(x){ return !E.isPast(x); })
      .sort(function(a, b){ return a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : 0; });
    if (coming.length) {
      html += '<h2 class="meet-day">Events</h2><ul class="proj-list">';
      coming.forEach(function(x){
        html += '<li' + (x.hidden ? ' class="is-paused"' : '') + '><div class="proj-main"><a class="proj-title" href="' + esc(eventUrl(x)) + '">' + esc(x.title) + '</a>' +
          '<span class="proj-meta">' + esc(E.when(x.startDate, x.endDate) + (timed(x) ? ', ' + x.startTime + '–' + endOf(x.startTime, evMinutes(x)) : '')) + (x.place ? ' · ' + esc(x.place) : '') + '</span>' +
          '<div class="proj-badges">' + kindBadge('event') + (x.hidden ? '<span class="badge">Hidden</span>' : '') + '</div></div></li>';
      });
      html += '</ul>';
    }
    var today = iso(new Date());
    MEETING_DAYS.forEach(function(d){
      // Ones whose end date has passed are over.
      var day = ms.filter(function(m){ return m.meeting.day === d[0] && !(m.meeting.until && m.meeting.until < today); })
        .sort(function(a, b){ return a.meeting.time.localeCompare(b.meeting.time) || a.title.localeCompare(b.title); });
      if (!day.length) return;
      html += '<h2 class="meet-day">' + d[1] + 's</h2><ul class="proj-list">';
      day.forEach(function(m){
        // Under its London day: where the reader is it may fall on another, which its text then says.
        var full = whenOf(m), when = !m.once && full.indexOf(d[1] + 's, ') === 0 ? full.slice(d[1].length + 3) : full;
        var meta = [esc(when), m.people + (m.people === 1 ? ' person' : ' people')];
        // Its coming dates moved one by one.
        Object.keys(m.moved || {}).sort().filter(function(k){ return k >= today || (!m.moved[k].cancelled && m.moved[k].date >= today); }).slice(0, 3).forEach(function(k){
          var x = m.moved[k];
          meta.push(esc(x.cancelled ? dayText(k) + ' cancelled' : dayText(k) + ' moved to ' + occText(x.date, x.time)));
        });
        if (m.mine && m.meetUrl) meta.push('<a href="' + esc(m.meetUrl) + '" target="_blank" rel="noopener">' + meetLabel(m.meeting) + '</a>');
        html += '<li' + (greyed(m) ? ' class="is-paused"' : '') + '><div class="proj-main">' + titleHtml(m, 'proj-title') +
          '<span class="proj-meta">' + meta.join(' · ') + '</span>' +
          '<div class="proj-badges">' + kindBadge(m.kind) + (m.w ? groupBadge(m.w) : '') + pausedBadge(m) + ownBadge(m) + '</div></div>' +
          (m.kind === 'project' ? joinHtml(m.w) : m.kind === 'meeting' ? (m.canEdit ? '<div class="join-wrap"><button type="button" class="join-btn cal-open" data-key="' + esc(keyOf(m)) + '"' + (m.once ? ' data-orig="' + esc(m.start) + '"' : '') + '>Edit</button></div>' : '') : m.kind === 'series' ? (m.mine || m.hidden || !(m.x.invite && m.x.invite.mode === 'join') ? '' : '<div class="join-wrap"><button type="button" class="join-btn cal-open" data-key="' + esc(keyOf(m)) + '">Join</button></div>') : m.mine ? '' : '<div class="join-wrap"><button type="button" class="join-btn cal-open" data-key="' + esc(keyOf(m)) + '">' + (asked[m.id] ? 'Asked' : 'Ask to join') + '</button></div>') + '</li>';
      });
      html += '</ul>';
    });
    return html;
  }

  function joinHtml(w){
    var members = w.members || [];
    var mine = members.some(isMe), joined = (w.joined || []).some(isMe);
    var label = !mine ? 'Join the project' : joined ? 'Leave' : 'On the project';
    // Joining is Projects' Edit (BOLDiquette › Who can see what).
    var may = mine || BOLD.can('projects', 'edit');
    var off = busy[w.cardId] || (mine && !joined) || !may;
    return '<div class="join-wrap"><button type="button" class="join-btn" data-id="' + esc(w.cardId) + '" data-action="' + (mine ? 'leave' : 'join') + '"' +
        (off ? ' disabled' : '') + (mine && !joined ? ' title="Its submitter and authors stay on the project"' : !may ? ' title="' + esc(BOLD.cannotReason('projects', 'edit')) + '"' : '') + '>' + label + '</button>' +
      '<span class="join-msg" role="status">' + (msgs[w.cardId] || '') + '</span></div>';
  }

  // A dated week, Monday first: a column per day (Saturday and Sunday only when used),
  // the events of each day across the top, an hour per row below, each meeting a block
  // from its start to its end; meetings that overlap sit side by side. A block opens
  // its page; yours are filled in. A meeting every N weeks shows in the weeks N apart
  // from its first date (`eventStart`), and every week if that isn't known.
  // 09:00–18:00 always shows at full height; earlier or later meetings stretch the
  // day only a little, squashed into a shaded band at the top or bottom.
  var HOUR = 48, EDGE = 12, CORE_FROM = 9, CORE_TO = 18; // px per hour, inside and outside the core
  var DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var pad = function(n){ return (n < 10 ? '0' : '') + n; };
  function minutes(hm){ var t = hm.split(':').map(Number); return t[0] * 60 + t[1]; }
  function iso(d){ return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function monday(offset){
    var d = new Date(); d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - (d.getDay() + 6) % 7 + offset * 7);
    return d;
  }
  // A meeting's occurrences from `from` to `to` (YYYY-MM-DD), each moved or cancelled one applied (functions/meeting-moves.js,
  // whose occurrences this follows; a cancelled one is kept, to show it) → [{ orig, date, time, minutes, moved, cancelled }].
  function addDays(isoDay, n){ var d = new Date(isoDay + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function occIn(m, from, to){
    var out = [], moved = m.moved || {}, mt = m.meeting;
    for (var d = addDays(from, -62); d <= addDays(to, 62); d = addDays(d, 1)) {
      if (MEETING_DAYS[(new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7][0] !== mt.day || !inWeek(m, d) || (mt.until && d > mt.until)) continue;
      var mv = moved[d];
      var x = mv && mv.cancelled ? { orig: d, date: d, time: mt.time, minutes: mt.minutes, moved: false, cancelled: true }
        : mv ? { orig: d, date: mv.date, time: mv.time, minutes: +mv.minutes || mt.minutes, moved: true } : { orig: d, date: d, time: mt.time, minutes: mt.minutes, moved: false };
      if (x.date >= from && x.date <= to) out.push(x);
    }
    return out;
  }
  function endOf(time, mins){ var e = minutes(time) + mins; return pad(Math.floor(e / 60) % 24) + ':' + pad(e % 60); }
  function dayText(isoDay){ var d = new Date(isoDay + 'T12:00:00Z'); return DAY_SHORT[(d.getUTCDay() + 6) % 7] + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()]; }
  function inWeek(m, day){
    if (!m.start) return true;
    var weeks = Math.round((Date.parse(day) - Date.parse(m.start)) / (7 * 86400000));
    return day >= m.start && weeks % (m.meeting.every || 1) === 0;
  }
  function weekHtml(ms, evs){
    var start = monday(weekOffset), dates = [];
    for (var i = 0; i < 7; i++) { var d = new Date(start); d.setDate(start.getDate() + i); dates.push(d); }
    var onDay = function(i){ var t = iso(dates[i]); return evs.filter(function(x){ return !timed(x) && x.startDate <= t && (x.endDate || x.startDate) >= t; }); };
    // A move of one occurrence being decided in its card: { m, orig, from (its date now), date, time, minutes }.
    var pend = null;
    if (pop && pop.edit && pop.orig && pop.edit.scope === 'once') {
      var pm = ms.filter(function(x){ return keyOf(x) === pop.key; })[0];
      var po = pm && occIn(pm, addDays(pop.orig, -62), addDays(pop.orig, 62)).filter(function(x){ return x.orig === pop.orig; })[0];
      if (po && (pop.edit.date !== po.date || pop.edit.time !== po.time || +pop.edit.minutes !== po.minutes))
        pend = { m: pm, orig: pop.orig, from: po.date, fromHere: here(po.date, po.time).date, date: pop.edit.date, time: pop.edit.time, minutes: +pop.edit.minutes || po.minutes };
    }
    // Each meeting's dates this week, moved ones where they were moved to: each { m, o, d, t }, `d` and `t` its
    // day and time where the reader is (here), which is where it's drawn; `o` stays London's. A day either
    // side is looked at too, since a London day's meeting can fall on the day before or after there.
    var first = iso(dates[0]), last = iso(dates[6]), occs = [];
    var add = function(m, o){ var h = here(o.date, o.time); if (h.date >= first && h.date <= last) occs.push({ m: m, o: o, d: h.date, t: h.time }); };
    ms.forEach(function(m){ occIn(m, addDays(first, -1), addDays(last, 1)).forEach(function(o){ add(m, o); }); });
    evs.filter(function(x){ return timed(x) && x.startDate >= addDays(first, -1) && x.startDate <= addDays(last, 1); }).forEach(function(x){
      add({ kind: 'event', id: x.slug, title: x.title, href: eventUrl(x), hidden: !!x.hidden, meeting: { time: x.startTime, minutes: evMinutes(x) }, ev: x },
        { orig: x.startDate, date: x.startDate, time: x.startTime, minutes: evMinutes(x), moved: false });
    });
    var cols = MEETING_DAYS.map(function(d, i){ return i; }).filter(function(i){
      return i < 5 || occs.some(function(x){ return x.d === iso(dates[i]); }) || onDay(i).length;
    });
    var from = Math.min.apply(null, occs.map(function(x){ return Math.floor(minutes(x.t) / 60); }).concat([CORE_FROM]));
    var to = Math.min(24, Math.max.apply(null, occs.map(function(x){ return Math.ceil((minutes(x.t) + x.o.minutes) / 60); }).concat([CORE_TO])));
    // Where a minute of the day sits: squashed before and after the core hours.
    var y = function(min){
      var h = Math.min(Math.max(min / 60, from), to);
      return (Math.min(h, CORE_FROM) - from) * EDGE + (Math.min(Math.max(h, CORE_FROM), CORE_TO) - CORE_FROM) * HOUR + Math.max(h - CORE_TO, 0) * EDGE;
    };
    // Back from a height to minutes of the day (dragging a meeting).
    var top = (CORE_FROM - from) * EDGE, core = (CORE_TO - CORE_FROM) * HOUR;
    geom = { dates: cols.map(function(i){ return iso(dates[i]); }), y: y, yInv: function(px){
      var h = px < top ? from + px / EDGE : px < top + core ? CORE_FROM + (px - top) / HOUR : CORE_TO + (px - top - core) / EDGE;
      return Math.round(Math.min(Math.max(h, from), to) * 60);
    } };
    var hours = [];
    for (var h = CORE_FROM; h < CORE_TO; h++) hours.push(h);
    if (from < CORE_FROM) hours.unshift(from);
    if (to > CORE_TO) hours.push(CORE_TO);
    var squash = (from < CORE_FROM ? '<span class="week-squash" style="top:0;height:' + y(CORE_FROM * 60) + 'px"></span>' : '') +
      (to > CORE_TO ? '<span class="week-squash" style="top:' + y(CORE_TO * 60) + 'px;height:' + (y(to * 60) - y(CORE_TO * 60)) + 'px"></span>' : '');
    var today = iso(new Date());
    var last = dates[6];
    var range = start.getDate() + (start.getMonth() !== last.getMonth() ? ' ' + MONTHS[start.getMonth()] : '') +
      '–' + last.getDate() + ' ' + MONTHS[last.getMonth()] + ' ' + last.getFullYear();
    var html = '<div class="cal-nav"><button type="button" class="view-btn cal-step" data-step="-1" aria-label="Previous week">&larr;</button>' +
      '<button type="button" class="view-btn cal-step" data-step="0"' + (weekOffset ? '' : ' disabled') + '>This week</button>' +
      '<button type="button" class="view-btn cal-step" data-step="1" aria-label="Next week">&rarr;</button>' +
      '<span class="cal-range">' + esc(range) + '</span></div>' +
      '<div class="week" style="--days:' + cols.length + '">' +
      '<div class="week-head"><span></span>' + cols.map(function(i){
        return '<span' + (iso(dates[i]) === today ? ' class="is-today"' : '') + '>' + DAY_SHORT[i] + ' ' + dates[i].getDate() + '</span>';
      }).join('') + '</div>';
    if (cols.some(function(i){ return onDay(i).length; })) {
      html += '<div class="week-head week-allday"><span></span>' + cols.map(function(i){
        return '<span>' + onDay(i).map(function(x){
          return '<a class="cal-chip' + (x.hidden ? ' is-paused' : '') + '" href="' + esc(eventUrl(x)) + '" title="' + esc(x.title + ' · ' + E.when(x.startDate, x.endDate) + (x.place ? ' · ' + x.place : '') + (x.hidden ? ' · Hidden' : '')) + '">' + esc(x.title) + '</a>';
        }).join('') + '</span>';
      }).join('') + '</div>';
    }
    html += '<div class="week-body" style="height:' + y(to * 60) + 'px">' +
      '<div class="week-hours">' + hours.map(function(h){ return '<span style="top:' + y(h * 60) + 'px">' + pad(h) + ':00</span>'; }).join('') + '</div>';
    cols.forEach(function(i){
      // Not before its first date or after its end date, and only in its weeks.
      var day = occs.filter(function(x){ return x.d === iso(dates[i]); })
        .map(function(x){ var s = minutes(x.t); return { m: x.m, o: x.o, d: x.d, t: x.t, s: s, e: s + x.o.minutes }; })
        .sort(function(a, b){ return a.s - b.s || a.e - b.e; });
      // Side by side: each meeting takes the first lane free at its start; a group of
      // overlapping meetings shares its width among the lanes it needed.
      var groups = [], cur = null;
      day.forEach(function(b){
        if (!cur || b.s >= cur.end) { cur = { end: b.e, items: [], lanes: [] }; groups.push(cur); }
        var lane = cur.lanes.findIndex(function(end){ return end <= b.s; });
        if (lane < 0) { lane = cur.lanes.length; cur.lanes.push(0); }
        cur.lanes[lane] = b.e; b.lane = lane; cur.items.push(b); cur.end = Math.max(cur.end, b.e);
      });
      html += '<div class="week-day">' + squash + hours.map(function(h){ return '<span class="week-line" style="top:' + y(h * 60) + 'px"></span>'; }).join('');
      // A move being decided in its card (dropped there, or typed in): where it would go, as the drag's preview.
      var ph = pend && /^\d\d:\d\d$/.test(pend.time) ? here(pend.date, pend.time) : null;
      if (ph && ph.date === iso(dates[i])) {
        var ps = minutes(ph.time), pm = pend.m;
        html += '<span class="week-block cal-' + pm.kind + (pm.mine ? ' is-mine' : '') + ' week-ghost is-pending" aria-hidden="true" style="top:' + y(ps) + 'px;height:' + Math.max(18, y(ps + pend.minutes) - y(ps) - 2) + 'px">' +
          '<span class="week-time">' + esc((ph.date !== pend.fromHere ? dayText(ph.date) + ', ' : '') + ph.time + '–' + endOf(ph.time, pend.minutes)) + '</span> ' + esc(pm.title) + '</span>';
      }
      groups.forEach(function(g){
        g.items.forEach(function(b){
          var m = b.m, o = b.o, n = g.lanes.length, tag = m.href ? 'a' : 'span';
          var drag = m.canEdit && (m.kind !== 'meeting' || m.once) && !m.paused && !m.hidden && m.start && !o.cancelled;
          html += '<' + tag + ' class="week-block cal-' + m.kind + (m.mine ? ' is-mine' : '') + (greyed(m) || o.cancelled ? ' is-paused' : '') + (o.moved ? ' is-moved' : '') + (o.cancelled ? ' is-cancelled' : '') + (drag ? ' is-draggable' : '') + (pend && pend.m === m && pend.orig === o.orig ? ' is-drag-source' : '') + '" data-key="' + esc(keyOf(m)) + '" data-orig="' + o.orig + '" draggable="false"' + (m.href ? ' href="' + esc(m.href) + '"' : '') +
            ' style="top:' + y(b.s) + 'px;height:' + Math.max(18, y(b.e) - y(b.s) - 2) + 'px;' +
            'left:calc(' + (b.lane * 100 / n) + '% + 2px);width:calc(' + (100 / n) + '% - 4px)" title="' + esc(m.title + ' · ' + (o.cancelled ? 'This occurrence is cancelled · ' : '') + (o.moved ? occText(o.date, o.time, o.minutes) + ', moved from ' + dayText(here(o.orig, m.meeting.time).date) + ' · ' : '') + (m.ev ? occText(o.date, o.time, o.minutes) + (m.ev.place ? ' · ' + m.ev.place : '') : whenOf(m)) + ' · ' + KIND_LABELS[m.kind] + (m.hidden ? ' · Hidden' : m.paused ? ' · Paused' : '') + (m.meeting.link ? ' · Own link' : '') + (drag ? (m.once ? ' · Drag to move it' : ' · Drag to move this occurrence') : '')) + '">' +
            '<span class="week-time">' + esc(b.t) + '</span> ' + esc(m.title) + (o.cancelled ? ' <span class="badge">Cancelled</span>' : o.moved ? ' <span class="badge">Moved</span>' : '') + (m.w ? ' ' + groupBadge(m.w) : '') + (m.meeting.link ? ' ' + ownBadge(m) : '') + '</' + tag + '>';
        });
      });
      html += '</div>';
    });
    // Laid out where the reader is; said to whoever isn't on London's clock.
    html += '</div></div>' +
      (away() ? '<p class="week-note">The week is in your time (' + esc(BOLD.timeZone().replace(/_/g, ' ')) + ', from Slack). Meetings are kept in London time.</p>' : '') +
      '<p class="week-note"><span class="week-key"></span> Yours' +
      (kind === 'all' ? ' <span class="week-key is-outline cal-project"></span> Projects <span class="week-key is-outline cal-study"></span> Supervision <span class="week-key is-outline cal-series"></span> Recurring' +
        (ms.some(function(m){ return m.kind === 'meeting'; }) ? ' <span class="week-key is-outline cal-meeting"></span> Meetings' : '') : '') +
      (ms.some(function(m){ return m.paused; }) ? ' <span class="week-key is-outline is-paused"></span> Paused' : '') +
      (ms.some(function(m){ return m.hidden; }) || evs.some(function(x){ return x.hidden; }) ? ' <span class="week-key is-outline is-paused"></span> Hidden' : '') + '</p>';
    return html;
  }

  function press(sel, attr, value){
    Array.prototype.forEach.call(document.querySelectorAll(sel), function(b){ b.setAttribute('aria-pressed', String(b.getAttribute(attr) === value)); });
  }
  function setView(v){
    view = v === 'list' ? 'list' : 'week';
    press('.view-btn[data-view]', 'data-view', view);
    try { localStorage.setItem(VIEW_KEY, view); } catch (e){}
    render();
  }
  function setKind(k){
    kind = KIND_LABELS[k] ? k : 'all';
    press('.kind-btn', 'data-kind', kind);
    try { localStorage.setItem(KIND_KEY, kind); } catch (e){}
    render();
  }
  Array.prototype.forEach.call(document.querySelectorAll('.view-btn[data-view]'), function(b){
    b.addEventListener('click', function(){ setView(b.getAttribute('data-view')); });
  });
  Array.prototype.forEach.call(document.querySelectorAll('.kind-btn'), function(b){
    b.addEventListener('click', function(){ setKind(b.getAttribute('data-kind')); });
  });
  try { view = localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'week'; kind = localStorage.getItem(KIND_KEY) || 'all'; } catch (e){}
  setView(view); setKind(kind);

  el('meetings').addEventListener('click', function(e){
    var step = e.target.closest('.cal-step');
    if (step) { var s = +step.getAttribute('data-step'); weekOffset = s ? weekOffset + s : 0; render(); return; }
    // A meeting's block (a plain click: a new tab still opens its page) or Ask to join.
    var opener = e.target.closest('.week-block:not(.cal-event), .cal-open');
    if (opener && !(e.metaKey || e.ctrlKey || e.shiftKey || e.button)) { e.preventDefault(); openPop(opener.getAttribute('data-key'), opener); return; }
    onJoin(e);
  });
  el('calPop').addEventListener('click', function(e){
    if (e.target.closest('.cal-pop-close')) { closePop(); return; }
    var m = pop && meetings(true).filter(function(x){ return keyOf(x) === pop.key; })[0];
    if (m && e.target.closest('.cal-ask, .cal-withdraw')) { askOrWithdraw(m, !!e.target.closest('.cal-ask')); return; }
    var sj = e.target.closest('.cal-series');
    if (m && sj && !sj.disabled) { joinSeries(m, sj.getAttribute('data-action')); return; }
    var pz = e.target.closest('.cal-pause');
    if (m && pz && !pz.disabled) { pauseOrResume(m, pz.getAttribute('data-action')); return; }
    if (m && e.target.closest('.cal-change')) { startEdit(m); return; }
    if (m && e.target.closest('.cal-e-cancel')) { pop.edit = null; render(); return; }
    if (m && e.target.closest('.cal-cancel-all')) { cancelMeeting(m); return; }
    if (m && e.target.closest('.cal-e-save')) { saveEdit(m, false); return; }
    if (m && e.target.closest('.cal-e-back, .cal-restore')) { saveEdit(m, true); return; }
    if (m && e.target.closest('.cal-cancel-one')) {
      var day = dayText(pop.orig), keep = { key: pop.key, orig: pop.orig, rect: pop.rect };
      BOLD.confirmAlways({ title: 'Cancel the ' + day + ' occurrence of “' + m.title + '”?', go: 'Cancel occurrence', no: 'Keep it', effects: ['Cancel it in everyone’s Google Calendar: Google emails its ' + (m.people === 1 ? 'guest' : m.people + ' guests'), 'The other occurrences stay as they are; you can restore it from its card'] })
        // (clicking the question closes the card: it's opened again on the occurrence)
        .then(function(ok){ if (ok) { pop = keep; saveEdit(m, false, true); } });
      return;
    }
    onJoin(e);
  });
  // A day, time or length changed in the card: the move drawn on the grid follows it.
  el('calPop').addEventListener('change', function(e){
    if (!pop || !pop.edit || !e.target.matches('.cal-e-date, .cal-e-time, .cal-e-min') || view !== 'week') return;
    readEdit();
    el('meetings').innerHTML = weekHtml(meetings(), events());
    placePop();
  });
  // Switching between this date and every date: the day field follows.
  el('calPop').addEventListener('change', function(e){
    if (!pop || !pop.edit || !e.target.matches('input[name=calScope]')) return;
    readEdit();
    if (pop.edit.scope === 'series' && pop.edit.date) pop.edit.day = weekdayOf(pop.edit.date);
    if (pop.edit.scope === 'once' && !pop.edit.date) pop.edit.date = pop.orig;
    render();
  });
  document.addEventListener('click', function(e){
    // (a button the card redrew away is no longer in the page: not a click outside)
    if (pop && document.contains(e.target) && !e.target.closest('#calPop, .week-block, .cal-open')) closePop();
  });
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && pop) closePop(); });

  // Dragging a meeting's block (a mouse or pen; on a touch screen, its card's Edit occurrence), as in Google
  // Calendar: the block stays, faded, and a preview follows the pointer, snapped to the day under it and to 15
  // minutes, with its new time; letting go opens its card to save the move (this occurrence or all); Escape stops.
  function dropAt(d, e){
    var body = el('meetings').querySelector('.week-body'), days = el('meetings').querySelectorAll('.week-day'), col = -1;
    if (!body || !geom) return null;
    Array.prototype.forEach.call(days, function(c, i){ var r = c.getBoundingClientRect(); if (e.clientX >= r.left && e.clientX < r.right) col = i; });
    if (col < 0) col = d.col;   // off the grid sideways: the day it was last over
    var mins = Math.round(geom.yInv(e.clientY - d.grab - body.getBoundingClientRect().top) / 15) * 15;
    mins = Math.max(0, Math.min(mins, 24 * 60 - d.o.minutes));
    return { col: col, mins: mins, date: geom.dates[col], time: pad(Math.floor(mins / 60)) + ':' + pad(mins % 60), el: days[col] };
  }
  function endDrag(){
    var d = drag; drag = null;
    if (!d) return null;
    if (d.ghost && d.ghost.parentNode) d.ghost.parentNode.removeChild(d.ghost);
    d.b.classList.remove('is-drag-source');
    document.documentElement.classList.remove('is-dragging-meeting');
    if (d.redraw) render();
    return d;
  }
  // The click a browser sends when the button comes up after a drag (on the block, or on the grid when let go
  // in another day): swallowed before anything sees it, or it would follow the block's link or close its card.
  function swallowClick(){ noClick = true; setTimeout(function(){ noClick = false; }, 400); }
  window.addEventListener('click', function(e){ if (noClick) { noClick = false; e.preventDefault(); e.stopPropagation(); } }, true);
  el('meetings').addEventListener('pointerdown', function(e){
    var b = e.target.closest('.week-block.is-draggable');
    if (!b || e.button !== 0 || e.pointerType === 'touch' || !geom) return;
    var key = b.getAttribute('data-key'), orig = b.getAttribute('data-orig');
    var m = meetings(true).filter(function(x){ return keyOf(x) === key; })[0];
    var o = m && occIn(m, addDays(orig, -62), addDays(orig, 62)).filter(function(x){ return x.orig === orig; })[0];
    if (!o) return;
    // `at`: where it's drawn (the reader's day and time); the grid's days and heights are theirs.
    var at = here(o.date, o.time);
    drag = { b: b, m: m, o: o, at: at, key: key, x: e.clientX, y: e.clientY, grab: e.clientY - b.getBoundingClientRect().top, col: Math.max(0, geom.dates.indexOf(at.date)), on: false };
  });
  document.addEventListener('pointermove', function(e){
    if (!drag) return;
    if (!drag.on && Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) < 6) return;
    e.preventDefault();
    if (!drag.on) {
      drag.on = true;
      if (pop) closePop();
      drag.b.classList.add('is-drag-source');
      document.documentElement.classList.add('is-dragging-meeting');
      drag.ghost = document.createElement('div');
      drag.ghost.className = drag.b.className.replace(/\b(is-draggable|is-moved|is-paused|is-drag-source)\b/g, '') + ' week-ghost';
      drag.ghost.setAttribute('aria-hidden', 'true');
    }
    var t = dropAt(drag, e);
    if (!t) return;
    drag.col = t.col; drag.to = t;
    var end = endOf(t.time, drag.o.minutes);
    drag.ghost.innerHTML = '<span class="week-time">' + (t.date !== drag.at.date ? esc(dayText(t.date)) + ', ' : '') + t.time + '–' + end + '</span> ' + esc(drag.m.title);
    drag.ghost.style.top = geom.y(t.mins) + 'px';
    drag.ghost.style.height = Math.max(18, geom.y(t.mins + drag.o.minutes) - geom.y(t.mins) - 2) + 'px';
    if (drag.ghost.parentNode !== t.el) t.el.appendChild(drag.ghost);
  });
  document.addEventListener('pointerup', function(){
    if (!drag) return;
    var d = endDrag();
    if (!d.on) return;
    swallowClick();
    var t = d.to;
    if (!t || (t.date === d.at.date && t.time === d.at.time)) return;
    var a = el('meetings').querySelector('.week-block[data-key="' + d.key.replace(/["\\]/g, '\\$&') + '"][data-orig="' + d.o.orig + '"]') || d.b;
    pop = { key: d.key, orig: d.o.orig, rect: a.getBoundingClientRect() };
    // Dropped at a day and time where the reader is: saved as London's.
    var to = london(t.date, t.time);
    startEdit(d.m, { scope: 'once', date: to.date, time: to.time, minutes: d.o.minutes, day: weekdayOf(to.date) });
  });
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && drag) { var d = endDrag(); if (d && d.on) { swallowClick(); } } });

  // Subscribe: your own link to the Calendar for a calendar app (calendarFeed in functions/api.js),
  // made the first time it's opened; New link replaces it, and the old one stops working.
  function subscribeHtml(url){
    var webcal = url.replace(/^https:/, 'webcal:');
    return '<p>Your own link: it stays up to date with what you see here, except your own meetings, which are already in your calendar. Keep it to yourself.</p>' +
      '<div class="cal-sub-btns"><a class="btn-box is-primary" target="_blank" rel="noopener" href="' + esc('https://calendar.google.com/calendar/r?cid=' + encodeURIComponent(webcal)) + '">Google Calendar</a>' +
      '<a class="btn-box" href="' + esc(webcal) + '">Apple Calendar or Outlook</a></div>' +
      BOLD.copyBoxHtml(url) +
      '<button type="button" class="btn-text cal-sub-reset">New link</button> <span class="muted">· the old one stops working</span>';
  }
  function feed(action){
    var panel = el('calSubPanel');
    panel.innerHTML = '<p>Loading&hellip;</p>';
    firebase.app().functions('europe-west2').httpsCallable('calendarFeed')({ action: action }).then(function(r){
      panel.innerHTML = subscribeHtml(r.data.url);
    }).catch(function(err){
      console.error('[BOLD Lab] the calendar link failed', err);
      panel.innerHTML = '<p>' + esc(err && err.code === 'functions/permission-denied' ? err.message : 'Couldn’t get your link. Try again.') + '</p>';
    });
  }
  el('calSub').addEventListener('click', function(){
    var open = el('calSubPanel').hidden;
    el('calSubPanel').hidden = !open;
    el('calSub').setAttribute('aria-expanded', String(open));
    if (open && !el('calSubPanel').querySelector('.copy-box')) feed('get');
  });
  el('calSubPanel').addEventListener('click', function(e){
    if (e.target.closest('.cal-sub-reset')) feed('reset');
  });

  // Join or leave an opt-in recurring event (eventSeries).
  function joinSeries(m, action){
    BOLD.confirmAlways({ title: (action === 'join' ? 'Join ' : 'Leave ') + m.title + '?', go: action === 'join' ? 'Join' : 'Leave',
      effects: [action === 'join' ? 'Google Calendar sends you the invitation' : 'Take you off its Google Calendar invitation'] }).then(function(ok){
      if (!ok) return;
      var k = keyOf(m);
      busy[k] = true; msgs[k] = ''; renderPop();
      firebase.app().functions('europe-west2').httpsCallable('eventSeries')({ action: action, id: m.id }).then(function(){
        busy[k] = false; msgs[k] = action === 'join' ? 'Joined: the invitation is on its way.' : 'Left.'; render();
      }).catch(function(err){ busy[k] = false; msgs[k] = esc((err && err.message) || 'Couldn’t do that — try again.'); render(); });
    });
  }

  // Pause or resume a meeting: projectWorkspace for a project, studies for a student's.
  function pauseOrResume(m, action){
    BOLD.confirmAlways(action === 'pause'
      ? { title: 'Pause “' + m.title + '”?', go: 'Pause', effects: ['Take its upcoming dates off everyone’s Google Calendar until it’s resumed (the invitation and Meet link stay the same)'] }
      : { title: 'Resume “' + m.title + '”?', go: 'Resume', effects: ['Put its upcoming dates back on everyone’s Google Calendar'] })
      .then(function(ok){ if (ok) sendPause(m, action); });
  }
  function sendPause(m, action){
    var k = keyOf(m), fns = firebase.app().functions('europe-west2'), call;
    busy[k] = true; msgs[k] = ''; render();
    try {
      call = m.kind === 'project' ? fns.httpsCallable('projectWorkspace')({ action: action, id: m.id, board: m.w.boardId || null })
        : fns.httpsCallable('studies')({ action: action, student: m.id });
    } catch (err){ call = Promise.reject(err); }
    call.then(function(){
      busy[k] = false; msgs[k] = action === 'pause' ? 'Paused.' : 'Resumed: its dates are back in everyone’s Google Calendar.'; render();
    }).catch(function(err){
      console.error('[BOLD Lab] ' + action + ' failed', err);
      busy[k] = false; msgs[k] = esc((err && err.message) || 'That didn’t work — try again.'); render();
    });
  }

  function askOrWithdraw(m, ask){
    var note = el('calPop').querySelector('.cal-ask-note');
    var text = note ? note.value : '';
    if (!ask) return sendAsk(m, ask, text);
    BOLD.confirmAction({ title: 'Ask to join ' + m.first + '’s meeting?', go: 'Ask', effects: ['Send ' + m.first + ' a Slack message from BOLD.OS asking them to approve it'] })
      .then(function(ok){ if (ok) sendAsk(m, ask, text); });
  }
  function sendAsk(m, ask, text){
    busy[m.id] = true; msgs[m.id] = ''; render();
    var call;
    try { call = firebase.app().functions('europe-west2').httpsCallable('studyRequest')(ask ? { action: 'request', student: m.id, note: text } : { action: 'withdraw', id: asked[m.id] }); }
    catch (err){ call = Promise.reject(err); }
    call.then(function(r){
      busy[m.id] = false;
      if (ask) asked[m.id] = (r.data || {}).id || true; else delete asked[m.id];
      msgs[m.id] = ask ? 'Asked: ' + esc(m.first) + ' gets a Slack message to approve it.' : '';
      render();
    }).catch(function(err){
      console.error('[BOLD Lab] studyRequest failed', err);
      busy[m.id] = false;
      msgs[m.id] = esc((err && err.message) || 'That didn’t work — try again.');
      render();
    });
  }

  function onJoin(e){
    var btn = e.target.closest('.join-btn');
    if (!btn || btn.disabled) return;
    var id = btn.getAttribute('data-id'), action = btn.getAttribute('data-action');
    var w = (data.project || []).filter(function(x){ return x.cardId === id; })[0];
    if (!w) return;
    var join = action === 'join';
    BOLD.confirmAlways({ title: (join ? 'Join “' : 'Leave “') + (w.title || 'this project') + '”?', go: join ? 'Join' : 'Leave', effects: join
      ? [w.slackChannel ? { key: 'slack', text: 'Invite you to ' + w.slackChannel + ' on Slack' } : '', 'Add you to its meeting on Google Calendar (Google emails you the invitation)', 'Share its slides and notes on Google Drive with you'].filter(Boolean)
      : ['Take you off its meeting on Google Calendar', 'Stop sharing its slides and notes with you'] })
      .then(function(ok){ if (ok) sendJoin(id, action, w, !!ok.skip.slack); });
  }
  function sendJoin(id, action, w, noSlack){
    busy[id] = true; msgs[id] = ''; render();
    var call;
    try { call = firebase.app().functions('europe-west2').httpsCallable('projectWorkspace')({ action: action, id: id, board: w.boardId || null, slack: noSlack ? false : undefined }); }
    catch (err){ call = Promise.reject(err); }
    call.then(function(r){
      var slack = (r.data || {}).slack;
      busy[id] = false;
      msgs[id] = action !== 'join' ? '' : slack && slack.error ? esc(slack.error)
        : 'Invited' + (slack && slack.url ? ' · <a href="' + esc(slack.url) + '" target="_blank" rel="noopener">Open in Slack</a>' : '');
      render();
    }).catch(function(err){
      console.error('[BOLD Lab] projectWorkspace ' + action + ' failed', err);
      busy[id] = false;
      msgs[id] = esc((err && err.message) || 'That didn’t work — try again.');
      render();
    });
  }

  // One query, or several merged (each item once, by `id`).
  function watch(key, queries, map, id){
    queries = [].concat(queries);
    var got = queries.map(function(){ return null; });
    queries.forEach(function(query, i){
      unsubs.push(query.onSnapshot(function(snap){
        got[i] = snap.docs.map(map);
        var seen = {};
        data[key] = [].concat.apply([], got.map(function(g){ return g || []; })).filter(Boolean)
          .filter(function(x){ var k = id ? x[id] : null; if (k == null) return true; if (seen[k]) return false; seen[k] = 1; return true; });
        render();
      }, function(err){
        console.error('[BOLD Lab] loading the calendar (' + key + ') failed', err);
        got[i] = got[i] || [];
        data[key] = data[key] || [];
        render();
      }));
    });
  }

  BOLD.onUser(function(user){
    me = user;
    unsubs.forEach(function(u){ u(); }); unsubs = []; seenProjects = false;
    if (!user || !db) return;
    var mine = String(user.email || '').toLowerCase(), signIn = unsubs;
    // A student's meeting opens their page: person.html?id=<their Slack id> (the people roster).
    db.collection('people').get().then(function(ps){
      ps.docs.forEach(function(d){ var e = String(d.data().email || '').toLowerCase(); if (e) slackIds[e] = d.id; });
      render();
    }).catch(function(){});
    // Projects' View: every workspace. Otherwise their own (if they may be on one), then the
    // others' titles and meetings (projectTitles: no links, files or people), to join.
    BOLD.onAccess(function(){
      if (signIn !== unsubs || seenProjects) return;
      seenProjects = true;
      var wsAll = db.collection('projectWorkspaces'), titles = db.collection('projectTitles');
      watch('project', BOLD.can('projects', 'view') ? wsAll : BOLD.can('projects', 'list') ? [wsAll.where('members', 'array-contains', mine), titles] : titles, function(d){
        return d.ref.parent.id === 'projectTitles' ? Object.assign({ cardId: d.id, titleOnly: true }, d.data()) : Object.assign({ cardId: d.id }, d.data());
      }, 'cardId');
    });
    watch('study', db.collection('studies'), function(d){ return Object.assign({ email: d.id }, d.data()); });
    watch('meeting', db.collection('oneOffMeetings').where('guests', 'array-contains', mine), function(d){ return Object.assign({ id: d.id }, d.data()); }, 'id');
    // PIs and admins query them all; everyone else the released ones and their own (firestore.rules).
    E.access(function(all){
      if (signIn !== unsubs) return; // signed out or in again meanwhile
      var ev = db.collection('events'), se = db.collection('eventSeries'), fields = function(d){ return d.data(); };
      watch('event', all ? ev : [ev.where('hidden', '==', false).where('visibleTo', 'in', BOLD.visibleLevels()), ev.where('createdBy', '==', user.email || '')], fields, 'slug');
      watch('series', all ? se : [se.where('hidden', '==', false).where('visibleTo', 'in', BOLD.visibleLevels()), se.where('organisers', 'array-contains', mine)], fields, 'id');
    });
    // My open requests to join a student's meeting.
    unsubs.push(db.collection('studyRequests').where('email', '==', String(user.email || '').toLowerCase()).where('status', '==', 'open').onSnapshot(function(snap){
      asked = {};
      snap.docs.forEach(function(d){ asked[d.data().student] = d.id; });
      render();
    }, function(err){ console.error('[BOLD Lab] loading your requests failed', err); }));
  });
})();
