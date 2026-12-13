// An event series (eventSeries/{id}; functions/series.js), the same on every series' page: the shared item (item.js), its title and
// description at the top and, in the side column, its details (when, who's invited, who sees it, its organisers…), each changed on
// its own with a pencil, then Hide, Pause and Remove. What's one series' own goes under the description: its occurrences
// (series-editions.js), or the group meetings' rota. On series.html, event.html (an occurrence's), the Festival's and
// Collaboration week's pages, and group-meetings.html. series.html?new is the form to add any event (formHtml): Once, a plain event
// (events/{slug}); more often, a series: with a recurring Google Calendar invite (kind 'meeting': a set day and time every 1–4
// weeks), or each occurrence with its own dates (kind 'editions').
//
// BoldSeries.mount({ body: its .hero, side: its details' place, id, isNew?, db?, public?, history?: the id of its history's section, comments?: false, onSeries?(series) })
window.BoldSeries = { mount: function(o){
  var esc = BOLD.escapeHtml, body = o.body, id = o.id || '', isNew = !!o.isNew, db = o.db || firebase.firestore(BOLD.getApp());
  var s = null, me = null, editing = null, busy = false, msg = '', item = null, roster = null, names = {};
  var E = window.BoldEvents;
  var OFTEN = [['w1', 'Every week'], ['w2', 'Every 2 weeks'], ['w3', 'Every 3 weeks'], ['w4', 'Every 4 weeks'],
    ['m1', 'Every month'], ['m2', 'Every 2 months'], ['m3', 'Every 3 months'], ['m4', 'Every 4 months'], ['m6', 'Every 6 months'], ['m12', 'Every year']];
  function isEditions(x){ return !!x && x.kind === 'editions'; }
  function oftenKey(c){ return (c && c.unit === 'week' ? 'w' : 'm') + ((c && c.every) || 1); }
  function cadenceText(c){ var o = OFTEN.filter(function(x){ return x[0] === oftenKey(c); })[0]; return o ? o[1] : 'Every ' + c.every + ' ' + c.unit + 's'; }
  var BACK = '<a class="back-link" href="events.html">&larr; All events</a>';
  var INVITE = [['group:exec', 'BOLD-exec'], ['group:staff', 'BOLD-staff and above'], ['group:internal', 'BOLD-internal and above'],
    ['group:associate', 'BOLD-associate and above'], ['group:everyone', 'Everyone in BOLD'], ['join', 'Whoever joins']];

  function call(data){ return firebase.app().functions('europe-west2').httpsCallable('eventSeries')(data); }
  function inviteKey(inv){ return inv && inv.mode === 'group' ? 'group:' + inv.group : 'join'; }
  function inviteText(inv){ return (INVITE.filter(function(o){ return o[0] === inviteKey(inv); })[0] || INVITE[INVITE.length - 1])[1]; }
  function nameOf(e){ return names[e] || String(e).split('@')[0]; }
  function isOrganiser(){ return !!(s && me && (s.organisers || []).indexOf(me.email.toLowerCase()) >= 0); }
  function canChange(){ return BOLD.isFullWrite() || isOrganiser(); }
  function invited(){ return !!(s && me && (s.guests || []).indexOf(me.email.toLowerCase()) >= 0); }
  // Its time is in the reader's timezone (their Slack profile's), once it's known.
  BOLD.onTimeZone(function(){ render(); });
  function render(){
    if (editing) { body.innerHTML = BACK + BoldLists.objectionHtml(editing.was) + formHtml(); return; }
    if (isNew) { body.innerHTML = BACK + '<h1>New event series</h1><p class="hero-note">' + esc(msg || 'Loading…') + '</p>'; return; }
    if (item) item.redraw();
  }
  function off(ok, why){ return ok && !busy ? '' : ' disabled title="' + esc(ok ? '' : why) + '"'; }
  var NOT_ORG = 'Only its organisers, PIs and admins can do this';

  BoldLists.extend('series', {
    owns: isOrganiser, whose: 'its organisers',
    over: function(){ return '<div><span class="eyebrow">Recurring event' + (s.pausedAt ? ' · paused' : '') + '</span></div>'; },
    sideTitle: function(){ return 'The series'; },
    lines: function(){
      var joined = me && (s.joined || []).indexOf(me.email.toLowerCase()) >= 0;
      return (s.error ? '<span class="sr-error">' + esc(s.error) + (canChange() ? ' <button type="button" class="btn-text sr-act" data-action="retry"' + off(true) + '>Try again</button>' : '') + '</span>' : '') +
        (!isEditions(s) && !s.hidden && s.invite && s.invite.mode === 'join' ? '<div class="sr-join"><button type="button" class="join-btn sr-act" data-action="' + (joined ? 'leave' : 'join') + '"' + (busy ? ' disabled' : '') + '>' + (joined ? 'Leave' : 'Join') + '</button>' +
          (joined ? 'Google Calendar has sent you the invitation.' : 'Join to get the Google Calendar invitation.') + '</div>' : '') +
        (msg ? '<p class="hero-note" role="status">' + esc(msg) + '</p>' : '');
    },
    rows: function(x){
      var ed = isEditions(x), url = ed ? '' : x.ownInvite ? (x.invite.mode === 'group' && BOLD.visibleLevels().indexOf(x.invite.group) >= 0 && x.meeting.link) : invited() && x.meetUrl;
      var pick = function(list, v, read){ return function(host){
        host.innerHTML = '<select>' + list.map(function(o){ return '<option value="' + o[0] + '"' + (o[0] === v ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>';
        return function(){ return read(host.firstChild.value); };
      }; };
      return [
        { key: 'when', label: 'When', html: ed ? esc(cadenceText(x.cadence)) : esc(meetingTextLocal(x.meeting, ' · London time')) + (url ? '<br><a href="' + esc(url) + '" target="_blank" rel="noopener">' + (/meet\.google/.test(url) ? 'Google Meet' : 'Its link') + '</a>' : ''), edit: function(host){ return whenEditor(host, x); } },
        ed ? { key: 'inviteGroup', label: 'Google Calendar invites', html: esc(E.inviteText(x.inviteGroup)), edit: pick(E.INVITE_GROUPS, x.inviteGroup || 'none', function(v){ return { inviteGroup: v }; }) }
          : { key: 'invite', label: 'Invited', html: x.invite && x.invite.mode === 'group' ? esc(inviteText(x.invite)) : 'Whoever joins' + ((x.joined || []).length ? ' · ' + x.joined.length + ' so far' : ''), edit: pick(INVITE, inviteKey(x.invite), function(v){ return { invite: inviteOf(v) }; }) },
        ed ? { key: 'proposals', label: 'Proposals', html: x.proposals ? 'Workshops, pitches and talks' : 'Not taken', edit: pick([['yes', 'Workshops, pitches and talks'], ['', 'Not taken']], x.proposals ? 'yes' : '', function(v){ return { proposals: !!v }; }) }
          : { key: 'requiredFor', label: 'Who must join', html: esc(x.requiredFor ? E.inviteText(x.requiredFor) : 'Nobody: it’s optional'), off: canChange() && !BOLD.isFullWrite() ? 'Only PIs and admins make one required' : '', edit: pick(REQUIRED, x.requiredFor || '', function(v){ return { requiredFor: v }; }) },
        'visibleTo',
      ].concat(me && (x.organisers || []).length ? [{ key: 'organisers', label: 'Organisers', html: x.organisers.map(function(e){ return esc(nameOf(e)); }).join('<br>'), edit: function(host){ return organisersEditor(host, x); } }] : []);
    },
    // What's saved of it: all that its kind has, and nothing of the other's.
    whole: whole, settle: whole,
    // What Google Calendar does with a change (functions/series.js syncSeries; index.js calendarUpdates): nothing, for one it never invites to.
    saveEffects: function(x, to){
      var differ = function(k){ return JSON.stringify(whole(x)[k]) !== JSON.stringify(to[k]); };
      if (x.hidden || x.ownInvite || (isEditions(x) && isEditions(to))) return [];
      return isEditions(to) ? ['Cancel its Google Calendar invite: Google emails everyone invited the cancellation'] : isEditions(x) ? ['Make its Google Calendar invite: Google emails everyone invited']
        : differ('meeting') ? ['Change it on Google Calendar: Google emails everyone invited the change'] : differ('invite') || differ('organisers') ? ['Change its guests on Google Calendar: Google emails them'] : [];
    },
    controls: function(){
      return isEditions(s) || s.ownInvite ? '' : '<button type="button" class="btn-text sr-act" data-action="' + (s.pausedAt ? 'resume' : 'pause') + '"' + off(canChange() && !s.hidden, s.hidden ? 'Not released yet' : NOT_ORG) + '>' + (s.pausedAt ? 'Resume' : 'Pause') + ' series</button>';
    },
    noun: function(){ return ' series'; },
    fixed: function(x){ return x.page === 'group-meetings.html' ? 'The rota’s meetings belong to it: hide it instead' : ''; },
    releaseEffects: function(x, hide){
      var ed = isEditions(x);
      if (x.ownInvite) return [hide ? 'Hide the series and every meeting from Events, the Calendar and the rota' : 'Show the series and every meeting in Events, the Calendar and the rota to everyone with Events access'];
      return hide ? (ed ? ['Hide it from the lab (its editions stay as they are)'] : ['Cancel it on Google Calendar: Google emails everyone invited the cancellation', 'Hide it from the lab'])
        : (ed ? ['Show it to the lab on Events'] : ['Make it on Google Calendar and invite ' + (x.invite.mode === 'group' ? inviteText(x.invite) : 'its organisers, and whoever joins') + ': Google emails them the invitation', 'Show it to the lab on Events and the Calendar'])
          .concat(x.probation && !x.probation.until ? ['Start its 7 days on probation, and tell the PIs and admins'] : []);
    },
    removeEffects: function(x){ return isEditions(x) ? ['Delete it for good (its editions stay, as events of their own)'] : x.hidden ? [] : ['Cancel it on Google Calendar: Google emails everyone invited the cancellation']; },
    labels: { kind: 'Kind', cadence: 'How often', proposals: 'Takes proposals', inviteGroup: 'Google Calendar invites', meeting: 'When', invite: 'Who’s invited', requiredFor: 'Who must join it', organisers: 'Organisers', hidden: 'Hidden' },
  });

  var REQUIRED = [['', 'Nobody: it’s optional'], ['associate', 'BOLD-associate and above'], ['internal', 'BOLD-internal and above'], ['staff', 'BOLD-staff and above'], ['exec', 'BOLD-exec']];
  function inviteOf(v){ return v.indexOf('group:') === 0 ? { mode: 'group', group: v.slice(6) } : { mode: 'join' }; }
  function whole(x){
    var ed = isEditions(x), o = { kind: ed ? 'editions' : 'meeting', title: x.title || '', description: x.description || '', organisers: x.organisers || [], visibleTo: x.visibleTo || 'internal' };
    return Object.assign(o, ed ? { cadence: x.cadence || { every: 1, unit: 'month' }, proposals: !!x.proposals, inviteGroup: x.inviteGroup || 'none' } : { meeting: x.meeting, invite: x.invite || { mode: 'join' }, requiredFor: x.requiredFor || '' });
  }
  // When: how often, and, with a recurring Google Calendar invite, its day, time and link.
  function whenEditor(host, x){
    var e = { often: isEditions(x) ? oftenKey(x.cadence) : 'w' + ((x.meeting || {}).every || 1), invite: !isEditions(x), meeting: x.meeting || null }, own = x.ownInvite ? ' disabled title="It has a Google Calendar invitation of its own"' : '';
    function take(){
      e.often = host.querySelector('.sr-often').value;
      var box = host.querySelector('.sr-has-invite');
      if (!box.disabled) e.invite = box.checked;
      if (document.getElementById('pmDay')) { var m = readMeetingEntry(); if (!m.error) e.meeting = m; }
    }
    function draw(){
      var weekly = e.often.charAt(0) === 'w', on = weekly && e.invite;
      host.innerHTML = '<label>How often<select class="sr-often"' + own + '>' + OFTEN.map(function(o){ return '<option value="' + o[0] + '"' + (o[0] === e.often ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
        '<label class="sr-check"' + (weekly ? '' : ' title="A recurring invite needs a set day every 1–4 weeks"') + '><input type="checkbox" class="sr-has-invite"' + (on ? ' checked' : '') + (weekly ? own : ' disabled') + '> A recurring Google Calendar invite</label>' +
        (on ? '<label>When (London time)</label>' + meetingEntryHtml(e.meeting) + (own ? '<p class="event-form-hint">Change it on Google Calendar too: BOLD.OS doesn’t change that invitation.</p>' : '') : '<p class="event-form-hint">Each occurrence has its own dates.</p>');
    }
    draw();
    host.onchange = function(ev){ if (/sr-(often|has-invite)/.test(ev.target.className)) { take(); draw(); } };
    return function(){
      take();
      var every = Number(e.often.slice(1));
      if (!(e.often.charAt(0) === 'w' && e.invite)) return { kind: 'editions', cadence: { every: every, unit: e.often.charAt(0) === 'w' ? 'week' : 'month' } };
      var m = readMeetingEntry();
      return m.error ? m : { kind: 'meeting', meeting: Object.assign(m, { every: every }) };
    };
  }
  function organisersEditor(host, x){
    var list = (x.organisers || []).slice();
    function draw(){
      host.innerHTML = '<ul class="sr-orgs">' + list.map(function(m, i){ return '<li><span>' + esc(nameOf(m)) + '</span>' + (list.length > 1 ? '<button type="button" class="btn-text danger" data-drop="' + i + '">Remove</button>' : '') + '</li>'; }).join('') + '</ul>' +
        '<select aria-label="Add an organiser"><option value="">Add an organiser…</option>' + (roster || []).filter(function(p){ return list.indexOf(p.email) < 0; }).map(function(p){ return '<option value="' + esc(p.email) + '">' + esc(p.name) + '</option>'; }).join('') + '</select>' +
        '<p class="event-form-hint">They change it, and are always invited.</p>';
    }
    draw();
    host.onclick = function(ev){ var b = ev.target.closest('[data-drop]'); if (b) { list.splice(+b.getAttribute('data-drop'), 1); draw(); } };
    host.onchange = function(ev){ if (ev.target.value) { list.push(ev.target.value); draw(); } };
    return function(){ return { organisers: list }; };
  }

  // The end of the form when it's a one-off event: no invite, proposals or organisers.
  function onceEnd(){
    return E.visibleSelectHtml('sr-visible', editing.visibleTo) + whyHtml() + '<p class="ev-error"' + (editing.error ? '' : ' hidden') + '>' + esc(editing.error || '') + '</p>' +
      '<div class="event-form-actions"><button type="button" class="ev-save sr-save"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Saving…' : 'Add') + '</button>' +
        '<button type="button" class="sr-cancel"' + (busy ? ' disabled' : '') + '>Cancel</button></div></div>';
  }
  function formHtml(){
    var e = editing;
    var opts = (roster || []).filter(function(p){ return e.organisers.indexOf(p.email) < 0; })
      .map(function(p){ return '<option value="' + esc(p.email) + '">' + esc(p.name) + '</option>'; }).join('');
    var once = e.often === 'once', weekly = e.often.charAt(0) === 'w', invite = weekly && e.hasInvite, ed = !invite;
    var oftens = [['once', 'Once']].concat(OFTEN);
    var head = '<h1>New event series</h1>' +
      '<div class="event-form sr-form" data-draft-scope="series">' +
        '<label>Title<input type="text" class="sr-title" maxlength="120" value="' + esc(e.title) + '" placeholder="' + (once ? 'Festival' : 'Hamming Sessions') + '"></label>' +
        '<label>What it’s for<textarea class="sr-desc md-field" rows="5" maxlength="5000">' + esc(e.description) + '</textarea></label>' +
        '<label>How often<select class="sr-often">' + oftens.map(function(o){ return '<option value="' + o[0] + '"' + (o[0] === e.often ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>';
    if (once) return head +
      '<div class="ev-row"><label>Starts<input type="date" class="sr-start1" value="' + esc(e.start || '') + '"></label>' +
      '<label>Ends<input type="date" class="sr-end1" value="' + esc(e.end || '') + '"></label></div>' +
      '<label>Place<input type="text" class="sr-place" maxlength="200" value="' + esc(e.place || '') + '"></label>' +
      E.inviteSelectHtml('sr-invite-group', e.inviteGroup) +
      '<p class="event-form-hint">It stays hidden — only you, PIs and admins see it — until you release it from its page.</p>' + onceEnd();
    return head +
        '<label class="sr-check"' + (weekly ? '' : ' title="A recurring invite needs a set day every 1–4 weeks"') + '>' +
          '<input type="checkbox" class="sr-has-invite"' + (invite ? ' checked' : '') + (weekly ? '' : ' disabled') + '> A recurring Google Calendar invite, at a set day and time</label>' +
        (ed ? '<p class="event-form-hint sr-check-hint">Without it, each occurrence is added by hand, with its own dates, place and programme.</p>' +
            '<label class="sr-check"><input type="checkbox" class="sr-proposals"' + (e.proposals ? ' checked' : '') + '> It takes proposals (workshops, pitches, talks)</label>' +
            E.inviteSelectHtml('sr-invite-group', e.inviteGroup) +
            '<p class="event-form-hint">To each occurrence, once it’s released; each can choose its own.</p>'
          : '<label>When (London time)</label>' + meetingEntryHtml(e.meeting) +
            '<label>Who’s invited<select class="sr-invite">' +
              INVITE.map(function(o){ return '<option value="' + o[0] + '"' + (o[0] === e.invite ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
            // Required (onboarding: each of that group, and those above it, must join it). PIs and admins set it.
            '<label>Who must join it<select class="sr-required"' + (BOLD.isFullWrite() ? '' : ' disabled title="Only PIs and admins make one required"') + '>' +
              REQUIRED.map(function(o){
                return '<option value="' + o[0] + '"' + (o[0] === (e.requiredFor || '') ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
            '<p class="event-form-hint">A required one is in their first steps at BOLD (Get started).</p>') +
        // Who sees it, its page and its editions (all kinds; a one-off event's own).
        E.visibleSelectHtml('sr-visible', e.visibleTo) +
        '<label>Organisers: they change it, and are always invited</label>' +
        '<ul class="sr-orgs">' + e.organisers.map(function(m, i){
          return '<li><span>' + esc(nameOf(m)) + '</span>' + (e.organisers.length > 1 ? '<button type="button" class="btn-text danger sr-org-remove" data-i="' + i + '">Remove</button>' : '') + '</li>';
        }).join('') + '</ul>' +
        '<select class="sr-pick" aria-label="Add an organiser"><option value="">' + (roster ? 'Add an organiser…' : 'Loading…') + '</option>' + opts + '</select>' +
        ('<p class="event-form-hint">' + (ed ? 'It stays hidden until you release it from its page; then you schedule its editions.' : 'It stays hidden, and nobody is invited, until you release it from its page.') + '</p>' + whyHtml()) +
        '<p class="ev-error"' + (e.error ? '' : ' hidden') + '>' + esc(e.error || '') + '</p>' +
        '<div class="event-form-actions"><button type="button" class="ev-save sr-save"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Saving…' : 'Add') + '</button>' +
          '<button type="button" class="sr-cancel"' + (busy ? ' disabled' : '') + '>Cancel</button></div>' +
      '</div>';
  }

  // What the form says now, kept across redraws.
  function keep(){
    if (!editing) return;
    var q = function(c){ return body.querySelector(c); };
    if (q('.sr-title')) editing.title = q('.sr-title').value;
    if (q('.sr-desc')) editing.description = q('.sr-desc').value;
    if (q('.sr-invite')) editing.invite = q('.sr-invite').value;
    if (q('.sr-required')) editing.requiredFor = q('.sr-required').value;
    if (q('.sr-visible')) editing.visibleTo = q('.sr-visible').value;
    if (q('.li-why')) editing.why = q('.li-why').value;
    if (q('.sr-often')) editing.often = q('.sr-often').value;
    if (q('.sr-has-invite') && !q('.sr-has-invite').disabled) editing.hasInvite = q('.sr-has-invite').checked;
    if (q('.sr-proposals')) editing.proposals = q('.sr-proposals').checked;
    if (q('.sr-invite-group')) editing.inviteGroup = q('.sr-invite-group').value;
    if (q('.sr-start1')) { editing.start = q('.sr-start1').value; editing.end = q('.sr-end1').value; editing.place = q('.sr-place').value; }
    if (document.getElementById('pmDay')) {
      editing.meeting = { day: document.getElementById('pmDay').value, time: document.getElementById('pmTime').value,
        minutes: Number(document.getElementById('pmMinutes').value), every: Number(document.getElementById('pmEvery').value),
        until: document.getElementById('pmUntil').value, link: document.getElementById('pmLink').value.trim() };
    }
  }

  function startEditing(){
    editing = { often: 'once', start: '', end: '', place: '', hasInvite: false, title: '', description: '', meeting: null, invite: 'join', proposals: false, inviteGroup: 'internal', visibleTo: 'internal', organisers: [me.email.toLowerCase()], error: '' };
    loadRoster(); render();
  }

  function loadRoster(){
    if (roster) return;
    db.collection('people').get().then(function(snap){
      roster = snap.docs.map(function(d){ var x = d.data(); return { name: x.name || x.email, email: String(x.email || '').toLowerCase() }; })
        .filter(function(p){ return p.email; }).sort(function(a, b){ return a.name.localeCompare(b.name); });
      roster.forEach(function(p){ names[p.email] = p.name; });
      keep(); render();
    }).catch(function(){ roster = []; keep(); render(); });
  }

  function save(){
    keep();
    var e = editing;
    if (e.often === 'once') { saveOnce(e); return; }
    var weekly = e.often.charAt(0) === 'w', ed = !(weekly && e.hasInvite), every = Number(e.often.slice(1));
    var meeting = ed ? null : readMeetingEntry();
    if (meeting && !meeting.error) meeting.every = every;
    if (!e.title.trim()) { e.error = 'Give it a title.'; render(); return; }
    if (meeting && meeting.error) { e.error = meeting.error; render(); return; }
    var inv = inviteOf(e.invite);
    var payload = { kind: ed ? 'editions' : 'meeting', title: e.title.trim(), description: e.description.trim(), organisers: e.organisers, visibleTo: e.visibleTo || 'internal' };
    if (ed) { payload.cadence = { every: every, unit: weekly ? 'week' : 'month' }; payload.proposals = e.proposals; payload.inviteGroup = e.inviteGroup || 'none'; } else { payload.meeting = meeting; payload.invite = inv; payload.requiredFor = e.requiredFor || ''; }
    addNew(e, 'eventSeries', 'event series', payload, e.organisers.length > 1 ? ['Tell its other organisers'] : []);
  }

  // A new one, hidden, then to its page, to release it.
  function addNew(e, store, one, after, effects){
    busy = true; e.error = ''; render();
    BoldLists.add({ store: store, after: after, one: one, form: body, hidden: true, effects: effects }).then(function(r){ location.replace(r.href); }, function(err){
      busy = false;
      if (!(err && err.cancelled)) { console.error('[BOLD Series] adding an event failed', err); e.error = BoldLists.whyNot(err); }
      render();
    });
  }
  function saveOnce(e){
    var r = BoldCollections.checkEvent({ title: e.title, startDate: e.start, endDate: e.end || e.start, place: e.place, description: e.description, inviteGroup: e.inviteGroup || 'none', visibleTo: e.visibleTo || 'internal' });
    if (r.error) { e.error = r.error; render(); return; }
    addNew(e, 'events', 'event', r.value);
  }
  // Why it's needed, kept as the form is drawn again.
  function whyHtml(){ return BoldLists.whyHtml(true, editing && editing.why); }

  var ACTS = {
    pause: ['Pause it?', ['Take its upcoming dates off everyone’s Google Calendar until it’s resumed (the invitation and link stay)']],
    resume: ['Resume it?', ['Put its upcoming dates back on everyone’s Google Calendar']],
    join: ['Join it?', ['Google Calendar sends you the invitation']],
    leave: ['Leave it?', ['Take you off its Google Calendar invitation']],
  };
  function act(action){
    var go = function(){
      busy = true; msg = ''; render();
      (action === 'pause' || action === 'resume' ? BoldLists.call({ action: 'act', act: action, store: 'eventSeries', id: s.id }) : call({ action: action, id: s.id })).then(function(){ busy = false; render(); })
        .catch(function(err){ busy = false; msg = (err && err.message) || 'Couldn’t do that. Try again.'; render(); });
    };
    if (action === 'retry') { go(); return; }
    BOLD.confirmAction({ title: ACTS[action][0], go: 'Go ahead', effects: ACTS[action][1] }).then(function(ok){ if (ok) go(); });
  }

  [body].concat(o.side || []).forEach(function(el){ el.addEventListener('click', function(ev){
    var t = ev.target.closest('button');
    if (!t || t.disabled) return;
    if (t.classList.contains('sr-act')) { act(t.getAttribute('data-action')); return; }
    if (t.classList.contains('sr-save')) { save(); return; }
    if (t.classList.contains('sr-cancel')) { location.href = 'events.html'; return; }
    if (t.classList.contains('sr-org-remove')) { keep(); editing.organisers.splice(+t.getAttribute('data-i'), 1); render(); return; }
  }); });
  body.addEventListener('change', function(ev){
    if (!editing) return;
    if (ev.target.classList.contains('sr-often') || ev.target.classList.contains('sr-has-invite')) { keep(); render(); return; }
    if (!ev.target.classList.contains('sr-pick') || !ev.target.value) return;
    keep(); editing.organisers.push(ev.target.value); render();
  });
  BOLD.onUser(function(user){
    me = user ? { email: user.email || '' } : null;
    if (!user) return;
    loadRoster();
    if (isNew) {
      BOLD.onAccess(function(){
        if (editing || !isNew) return;
        if (BOLD.can('events', 'edit')) {
          isNew = false;
          BoldLists.removed(db).then(function(r){
            if (!r) { startEditing(); return; }
            // One someone objected to: as it was, to fix and add again.
            var d = r.data;
            if (r.store === 'eventSeries') {
              startEditing();
              Object.assign(editing, { often: isEditions(d) ? oftenKey(d.cadence) : 'w' + ((d.meeting || {}).every || 1), hasInvite: !isEditions(d), title: d.title, description: d.description || '', meeting: d.meeting, invite: inviteKey(d.invite),
                proposals: !!d.proposals, inviteGroup: d.inviteGroup || 'none', requiredFor: d.requiredFor || '', visibleTo: d.visibleTo || 'internal', organisers: (d.organisers || []).slice() });
            }
            else { startEditing(); Object.assign(editing, { title: d.title, description: d.description || '', start: d.startDate, end: d.endDate, place: d.place || '', inviteGroup: d.inviteGroup || 'none', visibleTo: d.visibleTo || 'internal' }); }
            editing.was = r; render();
          });
        }
        else { msg = BOLD.cannotReason('events', 'edit'); render(); }
      });
      return;
    }
  });
  if (isNew) return;
  item = BoldItem.mount({ body: body, store: 'eventSeries', id: id, db: db, header: true, public: o.public, side: o.side, history: o.history, comments: o.comments, onItem: function(now){
    s = now;
    if (o.onSeries) o.onSeries(s);
  } });
} };
