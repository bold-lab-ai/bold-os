// An event's page: the shared item (item.js) as its header, with what only an event has (functions/collections.js `events`):
// when and where it is, who sees it and whom Google Calendar invites, the series it's an occurrence of, its days, time slots
// and sessions (event-sessions.js), the proposals it takes, and the projects presented at it. The whole of one added on the
// site (event.html?event=<slug>), or the top of a series' own page (#eventBody's data-event: the Festival, Collaboration
// Week). Signed out, a public one, read only (public-db.js). Hidden, or gone, the rest of its page is hidden too.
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
      // On event.html, an occurrence of a series without a page of its own: the series' switcher.
      if (series && !body.getAttribute('data-series') && window.SeriesEditions) SeriesEditions.mount(id, slug, false);
      showProposals(); redraw();
    }).catch(function(){});
  }
  function seriesLine(){
    if (!series || document.getElementById('editionSwitch')) return '';   // the switcher says it
    var c = series.cadence || { every: 1, unit: 'month' }, url = 'series.html?series=' + encodeURIComponent(series.id);
    return '<p class="event-series">An edition of <a href="' + url + '">' + esc(series.title) + '</a>, ' + (c.unit === 'month' && c.every === 12 ? 'every year' : 'every ' + (c.every > 1 ? c.every + ' ' + c.unit + 's' : c.unit)) + ' · <a href="' + url + '">all editions</a></p>';
  }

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
    lines: function(v){
      return '<p class="hero-when">' + esc(E.when(v.startDate, v.endDate)) + (v.place ? ' &middot; ' + esc(v.place) : '') + '</p>' +
        '<p class="event-series">Who can see it: ' + esc(E.visibleText(v.visibleTo)) + '</p>' +
        (v.inviteGroup && v.inviteGroup !== 'none' ? '<p class="event-series">Google Calendar ' + (v.hidden ? 'will invite ' : 'invites ') + esc(E.inviteText(v.inviteGroup)) + (v.hidden ? ', once it’s released' : '') + '.</p>' : '') +
        seriesLine() + (series ? BoldLists.probationHtml('eventSeries', series.id, series) : '');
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
    loadSeries(); drawSchedule();
    // A series' page lists them in its Projects tab instead.
    if (projectsEl && links) projectsEl.innerHTML = links.panelHtml();
  } });
  BOLD.onUser(function(user){ me = user ? { email: user.email || '' } : null; if (links && (user || BOLD.eventDbPublic)) links.load(user); drawSchedule(); });
  BOLD.onAccess(drawSchedule);
})();
