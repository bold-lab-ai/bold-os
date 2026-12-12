(function(){
  // An event series (eventSeries/{id}; functions/series.js), series.html?series=<id>: the shared item (item.js) as its header,
  // with what only a series has: how often it is, its recurring Google Calendar invite, if any (kind 'meeting': a set day and
  // time every 1–4 weeks; who's invited, Join, Leave, Pause, its Meet link), or else its occurrences (kind 'editions': the
  // Festival, Collaboration Week), each scheduled with its own dates (eventSeries 'nextEdition'); and its form (formHtml).
  // series.html?new is that form, to add any event: Once, a plain event (events/{slug}); more often, a series.
  var esc = BOLD.escapeHtml;
  var body = document.getElementById('seriesBody');
  if (!body || !BOLD.getAuth()) return;
  var db = null;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return; }
  var params = new URLSearchParams(location.search);
  var id = params.get('series') || '', isNew = params.has('new');
  // An event series (no invite) is its page (its own, or event.html with its switcher:
  // series-editions.js): here, only its form (&edit, back to &back after) or, before it has
  // an occurrence, a way to schedule the first.
  var editMode = params.has('edit'), backTo = params.get('back') || '';
  if (!/^[a-z0-9-]+\.html(\?[a-z0-9=&%._-]*)?$/i.test(backTo)) backTo = '';
  var s = null, me = null, editing = null, busy = false, msg = '', item = null, host = body, finish = null, roster = null, names = {};
  var editions = null, editionsUnsub = null, planning = null;   // planning: { start, end, error } for the next edition
  var E = window.BoldEvents;
  var OFTEN = [['w1', 'Every week'], ['w2', 'Every 2 weeks'], ['w3', 'Every 3 weeks'], ['w4', 'Every 4 weeks'],
    ['m1', 'Every month'], ['m2', 'Every 2 months'], ['m3', 'Every 3 months'], ['m4', 'Every 4 months'], ['m6', 'Every 6 months'], ['m12', 'Every year']];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function isEditions(x){ return !!x && x.kind === 'editions'; }
  function oftenKey(c){ return (c && c.unit === 'week' ? 'w' : 'm') + ((c && c.every) || 1); }
  function cadenceText(c){ var o = OFTEN.filter(function(x){ return x[0] === oftenKey(c); })[0]; return o ? o[1] : 'Every ' + c.every + ' ' + c.unit + 's'; }
  function addPeriod(iso, c){ return c.unit === 'week' ? addDays(iso, 7 * c.every) : addMonths(iso, c.every); }
  function addMonths(iso, n){
    var p = iso.split('-').map(Number), t = new Date(Date.UTC(p[0], p[1] - 1 + n, 1));
    var last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    t.setUTCDate(Math.min(p[2], last));
    return t.toISOString().slice(0, 10);
  }
  function addDays(iso, n){ var t = new Date(iso + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
  function daysBetween(a, b){ return Math.round((Date.parse(b) - Date.parse(a)) / 86400000); }
  // When the next edition is due (the last one's start plus the cadence), or '' if one is coming.
  function nextDue(){
    if (!editions || !editions.length || !s.cadence) return '';
    var today = new Date().toISOString().slice(0, 10);
    if (editions.some(function(e){ return (e.endDate || e.startDate) >= today; })) return '';
    return addPeriod(editions[editions.length - 1].startDate, s.cadence);
  }
  // On its series' own page (`page`, the Festival's…) if it has one.
  function editionUrl(e){ return s && s.page ? s.page + '?edition=' + encodeURIComponent(e.slug) : 'event.html?event=' + encodeURIComponent(e.slug); }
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
  // Its form, where it's being filled in (host): the whole page for a new one; otherwise, under its header.
  function render(){
    if (editing) { host.innerHTML = (!s ? BACK + BoldLists.objectionHtml(editing.was) : '') + formHtml(); return; }
    if (isNew) { body.innerHTML = BACK + '<h1>New event series</h1><p class="hero-note">' + esc(msg || 'Loading…') + '</p>'; return; }
    if (item) item.redraw();
  }
  // One without an invite is its occurrences' page, the next one's (series-editions.js): only its form is here, or what it is
  // until it has one. → false while it's leaving, or may be.
  function stays(){
    if (!s) return true;
    if (s.page === 'group-meetings.html' && !editMode) { location.replace(s.page); return false; }
    if (!isEditions(s) || editMode) return true;
    if (editions === null) return false;
    var today = new Date().toISOString().slice(0, 10), released = editions.filter(function(e){ return !e.hidden; });
    var best = released.filter(function(e){ return (e.endDate || e.startDate) >= today; })[0] || released[released.length - 1] || editions[editions.length - 1];
    if (best) location.replace(editionUrl(best));
    return !best;
  }
  function off(ok, why){ return ok && !busy ? '' : ' disabled title="' + esc(ok ? '' : why) + '"'; }
  var NOT_ORG = 'Only its organisers, PIs and admins can do this';

  BoldLists.extend('series', {
    owns: isOrganiser, whose: 'its organisers',
    over: function(){ return '<div><span class="eyebrow">Recurring event' + (s.pausedAt ? ' · paused' : '') + '</span></div>'; },
    lines: function(){
      var ed = isEditions(s), link = !ed && invited() && s.meetUrl ? '<a href="' + esc(s.meetUrl) + '" target="_blank" rel="noopener">' + (s.meeting.link ? 'Own link' : 'Google Meet') + '</a>' : '';
      var fact = function(k, v){ return '<div class="fact"><dt>' + k + '</dt><dd>' + v + '</dd></div>'; };
      var who = ed ? '' : (s.invite && s.invite.mode === 'group' ? inviteText(s.invite) + ' (invited)' : 'Whoever joins' + ((s.joined || []).length ? ' · ' + s.joined.length + ' so far' : '')) +
        (s.requiredFor ? ' · required for ' + E.inviteText(s.requiredFor) : '');
      var joined = me && (s.joined || []).indexOf(me.email.toLowerCase()) >= 0;
      return '<p class="hero-when">' + (ed ? esc(cadenceText(s.cadence)) + (s.proposals ? ' · takes proposals' : '') + (s.page ? ' · <a href="' + esc(s.page) + '">its page</a>' : '')
          : esc(meetingTextLocal(s.meeting, ' · London time')) + (link ? ' · ' + link : '')) + '</p>' +
        '<dl class="sr-facts">' + (ed ? '' : fact('Invited', esc(who))) + fact('Who can see it', esc(E.visibleText(s.visibleTo))) + fact('Organisers', (s.organisers || []).map(function(e){ return esc(nameOf(e)); }).join(', ')) + '</dl>' +
        (s.error ? '<span class="sr-error">' + esc(s.error) + (canChange() ? ' <button type="button" class="btn-text sr-act" data-action="retry"' + off(true) + '>Try again</button>' : '') + '</span>' : '') +
        (!ed && !s.hidden && s.invite && s.invite.mode === 'join' ? '<div class="sr-join"><button type="button" class="join-btn sr-act" data-action="' + (joined ? 'leave' : 'join') + '"' + (busy ? ' disabled' : '') + '>' + (joined ? 'Leave' : 'Join') + '</button>' +
          (joined ? 'Google Calendar has sent you the invitation.' : 'Join to get the Google Calendar invitation.') + '</div>' : '') +
        (msg ? '<p class="hero-note" role="status">' + esc(msg) + '</p>' : '');
    },
    controls: function(){
      return isEditions(s) ? '' : '<button type="button" class="btn-text sr-act" data-action="' + (s.pausedAt ? 'resume' : 'pause') + '"' + off(canChange() && !s.hidden, s.hidden ? 'Not released yet' : NOT_ORG) + '>' + (s.pausedAt ? 'Resume' : 'Pause') + '</button>';
    },
    after: function(){ return isEditions(s) ? editionsHtml() : ''; },
    releaseEffects: function(x, hide){
      var ed = isEditions(x);
      return hide ? (ed ? ['Hide it from the lab (its editions stay as they are)'] : ['Cancel it on Google Calendar: Google emails everyone invited the cancellation', 'Hide it from the lab'])
        : (ed ? ['Show it to the lab on Events'] : ['Make it on Google Calendar and invite ' + (x.invite.mode === 'group' ? inviteText(x.invite) : 'its organisers, and whoever joins') + ': Google emails them the invitation', 'Show it to the lab on Events and the Calendar'])
          .concat(x.probation && !x.probation.until ? ['Start its 7 days on probation, and tell the PIs and admins'] : []);
    },
    removeEffects: function(x){ return isEditions(x) ? ['Delete it for good (its editions stay, as events of their own)'] : x.hidden ? [] : ['Cancel it on Google Calendar: Google emails everyone invited the cancellation']; },
    labels: { kind: 'Kind', cadence: 'How often', proposals: 'Takes proposals', inviteGroup: 'Google Calendar invites', meeting: 'When', invite: 'Who’s invited', requiredFor: 'Who must join it', organisers: 'Organisers', hidden: 'Hidden' },
    edit: function(el, x, end){ host = el; finish = end; msg = ''; startEditing(); },
  });

  // Its occurrences, and scheduling the next.
  function editionsHtml(){
    var today = new Date().toISOString().slice(0, 10);
    var row = function(e){
      return '<li><a class="proj-title" href="' + esc(editionUrl(e)) + '">' + esc(E.when(e.startDate, e.endDate)) + '</a>' +
        (e.place ? ' <span class="sr-muted">· ' + esc(e.place) + '</span>' : '') + (e.hidden ? ' <span class="sr-hidden">Hidden</span>' : '') + '</li>';
    };
    var coming = (editions || []).filter(function(e){ return (e.endDate || e.startDate) >= today; });
    var past = (editions || []).filter(function(e){ return (e.endDate || e.startDate) < today; }).reverse();
    var due = nextDue(), dueText = due ? MONTHS[+due.slice(5, 7) - 1] + ' ' + due.slice(0, 4) : '';
    var plan = '';
    if (planning) {
      plan = '<div class="event-form sr-plan"><p class="event-form-head">The next edition</p>' +
        '<div class="ev-row"><label>Starts<input type="date" class="sr-start" value="' + esc(planning.start) + '"></label>' +
        '<label>Ends<input type="date" class="sr-end" value="' + esc(planning.end) + '"></label></div>' +
        '<p class="event-form-hint">It starts hidden, with the place and description of the last one; you build its programme on its page, then release it.</p>' +
        '<p class="ev-error"' + (planning.error ? '' : ' hidden') + '>' + esc(planning.error || '') + '</p>' +
        '<div class="event-form-actions"><button type="button" class="ev-save sr-plan-go"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Scheduling…' : 'Schedule it') + '</button>' +
        '<button type="button" class="sr-plan-cancel">Cancel</button></div></div>';
    }
    return '<h2 class="sr-head">Coming up</h2>' +
      (editions === null ? '<p class="sr-muted">Loading…</p>' : coming.length ? '<ul class="sr-editions">' + coming.map(row).join('') + '</ul>'
        : '<p class="sr-muted">' + (due ? 'The next one is due around ' + esc(dueText) + ', and isn’t scheduled yet.' : 'Nothing scheduled yet.') + '</p>') +
      (planning ? plan : '<button type="button" class="btn-text sr-plan-open"' + off(canChange(), NOT_ORG) + '>+ Schedule the next edition</button>') +
      (past.length ? '<h2 class="sr-head">Past</h2><ul class="sr-editions">' + past.map(row).join('') + '</ul>' : '');
  }
  function openPlanning(){
    var last = editions && editions[editions.length - 1];
    var start = nextDue() || (last ? addPeriod(last.startDate, s.cadence) : new Date().toISOString().slice(0, 10));
    var length = last ? daysBetween(last.startDate, last.endDate || last.startDate) : 0;
    planning = { start: start, end: addDays(start, length), error: '' };
    render();
  }
  function schedule(){
    planning.start = body.querySelector('.sr-start').value; planning.end = body.querySelector('.sr-end').value || planning.start;
    if (!planning.start || planning.end < planning.start) { planning.error = 'Give its first and last day, the last on or after the first.'; render(); return; }
    busy = true; planning.error = ''; render();
    call({ action: 'nextEdition', id: s.id, startDate: planning.start, endDate: planning.end }).then(function(r){
      location.href = 'event.html?event=' + encodeURIComponent(r.data.slug);
    }).catch(function(err){ busy = false; planning.error = (err && err.message) || 'Couldn’t schedule it — try again.'; render(); });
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
    var oftens = s ? OFTEN : [['once', 'Once']].concat(OFTEN);   // a recurring one stays recurring
    var head = (s ? '' : '<h1>New event series</h1>') +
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
              [['', 'Nobody: it’s optional'], ['associate', 'BOLD-associate and above'], ['internal', 'BOLD-internal and above'], ['staff', 'BOLD-staff and above'], ['exec', 'BOLD-exec']].map(function(o){
                return '<option value="' + o[0] + '"' + (o[0] === (e.requiredFor || '') ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
            '<p class="event-form-hint">A required one is in their first steps at BOLD (Get started).</p>') +
        // Who sees it, its page and its editions (all kinds; a one-off event's own).
        E.visibleSelectHtml('sr-visible', e.visibleTo) +
        '<label>Organisers: they change it, and are always invited</label>' +
        '<ul class="sr-orgs">' + e.organisers.map(function(m, i){
          return '<li><span>' + esc(nameOf(m)) + '</span>' + (e.organisers.length > 1 ? '<button type="button" class="btn-text danger sr-org-remove" data-i="' + i + '">Remove</button>' : '') + '</li>';
        }).join('') + '</ul>' +
        '<select class="sr-pick" aria-label="Add an organiser"><option value="">' + (roster ? 'Add an organiser…' : 'Loading…') + '</option>' + opts + '</select>' +
        (s ? '' : '<p class="event-form-hint">' + (ed ? 'It stays hidden until you release it from its page; then you schedule its editions.' : 'It stays hidden, and nobody is invited, until you release it from its page.') + '</p>' + whyHtml()) +
        '<p class="ev-error"' + (e.error ? '' : ' hidden') + '>' + esc(e.error || '') + '</p>' +
        '<div class="event-form-actions"><button type="button" class="ev-save sr-save"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Saving…' : s ? 'Save' : 'Add') + '</button>' +
          '<button type="button" class="sr-cancel"' + (busy ? ' disabled' : '') + '>Cancel</button></div>' +
      '</div>' +
      (s && isEditions(s) ? '<div class="event-controls">' +
        '<button type="button" class="btn-text li-release">' + (s.hidden ? 'Release the series' : 'Hide the series') + '</button>' +
        '<button type="button" class="btn-text danger li-remove">Delete the series</button></div>' : '');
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
    editing = s ? { often: isEditions(s) ? oftenKey(s.cadence) : 'w' + ((s.meeting || {}).every || 1), hasInvite: !isEditions(s), title: s.title, description: s.description || '',
        meeting: s.meeting, invite: inviteKey(s.invite), proposals: !!s.proposals, inviteGroup: s.inviteGroup || 'none', requiredFor: s.requiredFor || '', visibleTo: s.visibleTo || 'internal', organisers: (s.organisers || []).slice(), error: '' }
      : { often: 'once', start: '', end: '', place: '', hasInvite: false, title: '', description: '', meeting: null, invite: 'join', proposals: false, inviteGroup: 'internal', visibleTo: 'internal', organisers: [me.email.toLowerCase()], error: '' };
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
    var inv = e.invite.indexOf('group:') === 0 ? { mode: 'group', group: e.invite.slice(6) } : { mode: 'join' };
    var payload = { kind: ed ? 'editions' : 'meeting', title: e.title.trim(), description: e.description.trim(), organisers: e.organisers, visibleTo: e.visibleTo || 'internal' };
    if (ed) { payload.cadence = { every: every, unit: weekly ? 'week' : 'month' }; payload.proposals = e.proposals; payload.inviteGroup = e.inviteGroup || 'none'; } else { payload.meeting = meeting; payload.invite = inv; payload.requiredFor = e.requiredFor || ''; }
    if (!s) { addNew(e, 'eventSeries', 'event series', payload, e.organisers.length > 1 ? ['Tell its other organisers'] : []); return; }
    var send = function(){
      busy = true; e.error = ''; render();
      BoldLists.call({ action: 'save', store: 'eventSeries', id: s.id, after: payload }).then(function(){
        busy = false; close('Saved.');
      }).catch(function(err){
        busy = false; e.error = (err && err.message) || 'Couldn’t save — try again.'; render();
      });
    };
    if (s.hidden || (ed && isEditions(s))) { send(); return; }
    BOLD.confirmAlways({ title: 'Save it?', go: 'Save', effects: [ed ? 'Cancel its Google Calendar invite: Google emails everyone invited the cancellation'
      : isEditions(s) ? 'Make its Google Calendar invite: Google emails everyone invited' : 'Change it on Google Calendar: Google emails everyone invited the change'] })
      .then(function(ok){ if (ok) send(); });
  }

  // Done with the form: back where it was opened from, or to the series.
  function close(said){
    if (!s) { location.href = 'events.html'; return; }
    if (backTo) { location.href = backTo; return; }
    editing = null; editMode = false; finish(said);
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

  body.addEventListener('click', function(ev){
    var t = ev.target.closest('button');
    if (!t || t.disabled) return;
    if (t.classList.contains('sr-act')) { act(t.getAttribute('data-action')); return; }
    if (t.classList.contains('sr-save')) { save(); return; }
    if (t.classList.contains('sr-cancel')) { close(); return; }
    if (t.classList.contains('sr-org-remove')) { keep(); editing.organisers.splice(+t.getAttribute('data-i'), 1); render(); return; }
    if (t.classList.contains('sr-plan-open')) { openPlanning(); return; }
    if (t.classList.contains('sr-plan-cancel')) { planning = null; render(); return; }
    if (t.classList.contains('sr-plan-go')) { schedule(); }
  });
  body.addEventListener('change', function(ev){
    if (!editing) return;
    if (ev.target.classList.contains('sr-often') || ev.target.classList.contains('sr-has-invite')) { keep(); render(); return; }
    if (!ev.target.classList.contains('sr-pick') || !ev.target.value) return;
    keep(); editing.organisers.push(ev.target.value); render();
  });
  // Its editions: all of them for PIs, admins and its organisers, the released ones for the rest.
  function watchEditions(){
    if (editionsUnsub || !isEditions(s)) return;
    var q = db.collection('events').where('series', '==', s.id);
    if (!canChange()) q = q.where('hidden', '==', false).where('visibleTo', 'in', BOLD.visibleLevels());
    editionsUnsub = q.onSnapshot(function(snap){
      editions = snap.docs.map(function(d){ return d.data(); }).filter(function(e){ return e.startDate; })
        .sort(function(a, b){ return a.startDate < b.startDate ? -1 : 1; });
      if (!editing && stays()) render();
    }, function(err){ console.error('[BOLD Series] loading its editions failed', err); editions = []; render(); });
  }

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
            if (r.store === 'eventSeries') { s = d; startEditing(); s = null; }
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
  if (editMode) window.history.replaceState(null, '', location.pathname + location.search + '#edit');   // opens its form (item.js)
  item = BoldItem.mount({ body: body, store: 'eventSeries', id: id, header: true, onItem: function(now){
    s = now;
    if (s) watchEditions();
    return stays();
  } });
  BOLD.onAccess(function(){ if (editionsUnsub) { editionsUnsub(); editionsUnsub = null; } if (s) watchEditions(); });
})();
