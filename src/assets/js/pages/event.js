// An event's page: the shared item (item.js) as its header, with what only an event has (functions/collections.js `events`):
// when and where it is, who sees it and whom Google Calendar invites, the series it's an occurrence of, its days, time slots
// and sessions (event-sessions.js), the proposals it takes, and the projects presented at it. The whole of one added on the
// site (event.html?event=<slug>), or the top of a series' own page (#eventBody's data-event: the Festival, Collaboration
// Week), under that series' own header (series.js), the same on every series' page. Signed out, a public one, read only (public-db.js). Hidden, or gone, the rest of its page is hidden too.
(function(){
  var esc = BOLD.escapeHtml, E = window.BoldEvents, body = document.getElementById('eventBody');
  if (!body || !BOLD.getAuth()) return;
  var db = BOLD.eventDb ? BOLD.eventDb() : firebase.firestore(BOLD.getApp());
  var slug = body.getAttribute('data-event') || new URLSearchParams(location.search).get('event') || '', rest = document.querySelector('main');
  var x = null, me = null, series = null, seriesFor = '', item = null;
  var redraw = function(){ if (item) item.redraw(); };

  // ---------- its programme ----------
  var schedEl = document.getElementById('eventSchedule'), types = JSON.parse((document.getElementById('eventTypes') || {}).textContent || '{}');
  var schedule = schedEl && slug ? EventSessions.mount(schedEl, slug, types) : null;
  function drawSchedule(){ if (schedule) schedule.update(x, BOLD.isFullWrite(), me); }

  // ---------- the series it's an occurrence of (eventSeries; series.html), if any ----------
  function organises(){ return !!(series && me && (series.organisers || []).indexOf(me.email.toLowerCase()) >= 0); }
  function loadSeries(){
    var id = (x && x.series) || '';
    if (id === seriesFor) return;
    seriesFor = id; series = null;
    if (!id) return;
    db.collection('eventSeries').doc(id).get().then(function(d){
      if (seriesFor !== id) return;
      series = d.exists ? d.data() : null;
      // On event.html, an occurrence of a series without a page of its own: the series' header, and its occurrences.
      if (series && !OWN) { showSeries(id); SeriesEditions.mount(id, slug, false); }
      showProposals(); redraw();
    }).catch(function(){});
  }
  var OWN = body.getAttribute('data-series'), seriesEl = document.getElementById('seriesBody'), shown = false;
  function showSeries(id){
    if (shown) return;
    shown = true; seriesEl.hidden = false;
    BoldSeries.mount({ body: seriesEl, id: id, db: db, public: true, history: 'seriesHistory', comments: false, onSeries: function(now){ if (now && series) { series = now; redraw(); } } });
  }
  if (OWN) showSeries(OWN);
  function under(v){ return shown && !!v.series; }

  // ---------- its proposals, when its series takes them ----------
  var propsEl = document.getElementById('eventProposals'), proposals = null;
  function showProposals(){
    if (!propsEl) return;
    propsEl.hidden = !(series && series.proposals && x && !x.page);
    if (propsEl.hidden || proposals) return;
    document.getElementById('eventPropose').href = 'event-collaboration-week-propose.html?event=' + encodeURIComponent(slug);
    proposals = EventProposals.mount(document.getElementById('eventProposalsList'), slug);
    proposals.update(me);
  }

  // ---------- the projects presented at it, and adding it to one (project-links.js) ----------
  var projectsEl = document.getElementById('eventProjects');
  var links = window.BoldProjectLinks ? BoldProjectLinks.create({
    field: 'id', slug: slug,
    occasion: function(){ return x ? { kind: 'event', id: slug, label: x.title || slug } : null; },
    prefill: function(){ return x ? { title: x.title, date: x.startDate } : {}; },
    onChange: redraw
  }) : null;

  function invites(v){ return !!v.inviteGroup && v.inviteGroup !== 'none' && !E.isPast(v); }
  BoldLists.extend('event', {
    owns: function(v){ return String(v.createdBy || '').toLowerCase() === BoldLists.mail() || organises(); },
    over: function(){ return '<div><span class="eyebrow">' + (E.isPast(x) ? 'Past' : 'Upcoming') + '</span></div>'; },
    // Under its series: which one it is, rather than the series' name again.
    part: function(v){ body.classList.toggle('is-part', under(v)); if (!under(v)) return ''; var t = (series && v.title !== series.title && v.title) || ''; return (t ? esc(t) + ' · ' : '') + esc(E.when(v.startDate, v.endDate)); },
    noun: function(v){ return under(v) ? ' this occurrence' : ''; },
    noAbout: function(v){ return under(v) && !!series && (series.description || '').trim() === (v.description || '').trim(); },
    lines: function(v){
      var on = under(v), where = [on ? '' : esc(E.when(v.startDate, v.endDate)), v.place ? esc(v.place) : ''].filter(Boolean).join(' &middot; ');
      return (where ? '<p class="hero-when">' + where + '</p>' : '') +
        (on ? '' : '<p class="event-series">Who can see it: ' + esc(E.visibleText(v.visibleTo)) + '</p>') +
        (v.inviteGroup && v.inviteGroup !== 'none' ? '<p class="event-series">Google Calendar ' + (v.hidden ? 'will invite ' : 'invites ') + esc(E.inviteText(v.inviteGroup)) + (v.hidden ? ', once it’s released' : '') + '.</p>' : '');
    },
    after: function(){ return links && !projectsEl ? links.lineHtml() : ''; },
    releaseEffects: E.visibilityEffects,
    removeEffects: function(v){ return invites(v) ? ['Cancel its Google Calendar invitation: Google emails ' + E.inviteText(v.inviteGroup) + ' the cancellation'] : []; },
    // Google says so when its days or who's invited change (functions/series.js syncOccurrence).
    saveEffects: function(v, to){
      var moved = v.startDate !== to.startDate || (v.endDate || v.startDate) !== to.endDate || (v.inviteGroup || 'none') !== to.inviteGroup;
      return v.hidden || !moved || !(invites(v) || invites(to)) ? [] : ['Change its Google Calendar invitation: Google emails ' + E.inviteText(invites(to) ? to.inviteGroup : v.inviteGroup) + (invites(to) ? '' : ' the cancellation')];
    },
    // Who sees an occurrence is its series' to say.
    form: function(f){ var s = f.querySelector('[data-key="visibleTo"]'); if (s && x && x.series) { s.disabled = true; s.title = 'Set on its series: its editions follow it'; } },
  });

  item = BoldItem.mount({ body: body, store: 'events', id: slug, db: db, header: true, public: true, onItem: function(now){
    // One with a page of its own reached at event.html?event=<slug>, e.g. from the Network or a tag: that page, on this one.
    if (now && now.page && !body.getAttribute('data-event') && /^[a-z0-9-]+\.html(\?edition=[a-z0-9-]+)?$/.test(now.page)) {
      location.replace(now.page.split('?')[0] + '?edition=' + encodeURIComponent(slug) + location.hash); return false;
    }
    x = now;
    if (rest) rest.hidden = !x;
    var h = document.querySelector('#listItemHistory h2');
    if (h) h.textContent = x && x.series ? 'History of this occurrence' : 'History';
    loadSeries(); drawSchedule();
    // A series' page lists them in its Projects tab instead.
    if (projectsEl && links) projectsEl.innerHTML = links.panelHtml();
  } });
  BOLD.onUser(function(user){ me = user ? { email: user.email || '' } : null; if (links && (user || BOLD.eventDbPublic)) links.load(user); drawSchedule(); });
  BOLD.onAccess(drawSchedule);
})();
