// Standalone Live Synchronized Slideshow tab & overlay (project.html#id=…&tab=slides):
// - Two meeting modes: Project weekly meeting (member-by-member) and 5-min Pan summary (linked sub-projects + 5:00 timer)
// - Real-time presenter sync via Firestore onSnapshot (liveDeck/state + liveViewers) with seamless presenter handoff
// - "You're up next!" instant in-app alert + gentle chime + browser notification (+ server Inbox notification)
// - Custom Markdown & image slides/notes per week (deckSlides) + Save to Presentations archive.
(function(){
  'use strict';
  var esc = BOLD.escapeHtml;
  var LD = window.BoldLiveDeck;

  var state = {
    pid: '',
    cardId: '',
    boardId: '',
    title: '',
    weekKey: '',
    deckMode: 'project', // 'project' | 'pan'
    data: null,
    customSlides: [],
    liveState: null,
    viewersRaw: [],
    following: true,
    localSlide: 0,
    editingSlide: null,
    loading: false,
    busy: false,
    error: '',
    status: '',
    presentOpen: false
  };

  var db = null, me = null, mountEl = null, presentEl = null, keyHandler = null;
  var deckUnsub = null, viewersUnsub = null, slidesUnsub = null;
  var heartbeatTimer = null, countdownTimer = null;
  var lastUpNextAlertKey = '';

  function lower(s){ return String(s || '').trim().toLowerCase(); }
  function myEmail(){ return lower(me && me.email); }
  function myName(){ return (me && me.displayName) || (myEmail().split('@')[0]) || 'Member'; }
  function wsRef(){ return db.collection('projectWorkspaces').doc(state.pid); }
  function liveStateRef(){ return wsRef().collection('liveDeck').doc('state'); }
  function myViewerRef(){ return wsRef().collection('liveViewers').doc(myEmail()); }
  function callLiveDeck(payload){
    return firebase.app().functions('europe-west2').httpsCallable('projectLiveDeck')(payload).then(function(r){ return r.data; });
  }
  function isLivePresenter(){
    return !!(state.liveState && state.liveState.active && state.liveState.presenter && lower(state.liveState.presenter.email) === myEmail());
  }
  function canControlDeck(){
    return !!(state.data && state.data.isMember);
  }

  function playGentleChime(){
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      var ctx = new Ctx(), now = ctx.currentTime;
      [523.25, 659.25].forEach(function(freq, i){
        var osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.type = 'sine'; osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.001, now + i * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.08, now + i * 0.14 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.14 + 0.28);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(now + i * 0.14); osc.stop(now + i * 0.14 + 0.3);
      });
    } catch (e){}
  }

  function maybeAlertUpNext(live){
    if (!live || !live.active || !live.upNext || !live.upNext.email) return;
    if (lower(live.upNext.email) !== myEmail() || isLivePresenter()) return;
    var key = (live.weekKey || '') + ':' + String(live.upNext.slideIndex);
    if (key === lastUpNextAlertKey) return;
    lastUpNextAlertKey = key;
    playGentleChime();
    try {
      if (window.Notification && Notification.permission === 'granted') {
        new Notification('You’re up next — ' + state.title, {
          body: 'Your weekly slide is next. Get ready to take presenter in BOLD.OS.'
        });
      }
    } catch (e){}
  }

  // ---------- Realtime Subscriptions ----------
  function stopLiveSubs(){
    if (deckUnsub) { deckUnsub(); deckUnsub = null; }
    if (viewersUnsub) { viewersUnsub(); viewersUnsub = null; }
    if (slidesUnsub) { slidesUnsub(); slidesUnsub = null; }
    stopHeartbeat();
    stopCountdown();
  }
  function startLiveSubs(pid){
    stopLiveSubs();
    if (!db || !pid) return;
    deckUnsub = db.collection('projectWorkspaces').doc(pid).collection('liveDeck').doc('state').onSnapshot(function(snap){
      state.liveState = snap.exists ? snap.data() : null;
      if (state.liveState && state.liveState.active && state.following) {
        if (state.liveState.mode && state.liveState.mode !== state.deckMode) state.deckMode = state.liveState.mode;
        state.localSlide = state.liveState.slideIndex || 0;
      }
      maybeAlertUpNext(state.liveState);
      draw();
      if (state.presentOpen) renderPresent();
    }, function(err){ console.error('[BOLD LiveSlides] state listener failed', err); });

    viewersUnsub = db.collection('projectWorkspaces').doc(pid).collection('liveViewers').onSnapshot(function(snap){
      state.viewersRaw = snap.docs.map(function(d){ return d.data(); });
      if (state.presentOpen) renderPresent();
    }, function(){});

    slidesUnsub = db.collection('projectWorkspaces').doc(pid).collection('deckSlides').onSnapshot(function(snap){
      state.customSlides = snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); });
      draw();
      if (state.presentOpen) renderPresent();
    }, function(err){ console.error('[BOLD LiveSlides] slides listener failed', err); });
  }

  function sendViewerHeartbeat(){
    if (!db || !state.pid || !myEmail() || !state.presentOpen) return;
    myViewerRef().set({ email: myEmail(), name: myName(), at: Date.now() }).catch(function(){});
  }
  function startHeartbeat(){
    stopHeartbeat();
    sendViewerHeartbeat();
    heartbeatTimer = setInterval(sendViewerHeartbeat, 20000);
  }
  function stopHeartbeat(){
    if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
    if (db && state.pid && myEmail()) myViewerRef().delete().catch(function(){});
  }
  function startCountdown(){
    stopCountdown();
    countdownTimer = setInterval(function(){
      if (!state.presentOpen || !presentEl) return;
      var el = presentEl.querySelector('#lsPanTimer');
      if (el && state.liveState && state.liveState.timerEndsAt) {
        var txt = LD.formatCountdown(state.liveState.timerEndsAt, Date.now());
        el.textContent = txt;
        el.classList.toggle('is-over', txt.charAt(0) === '+');
      }
    }, 1000);
  }
  function stopCountdown(){
    if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
  }

  // ---------- Slide Builders & State Sync ----------
  function weekCustomSlides(){
    return state.customSlides.filter(function(s){ return s.weekKey === state.weekKey; });
  }
  function currentSlides(){
    var d = state.data || {};
    if (state.deckMode === 'pan') {
      return LD.buildPanSlides({
        title: d.title || state.title,
        oneLiner: d.oneLiner || '',
        weekKey: d.weekKey || state.weekKey,
        linkedProjects: d.linkedProjects || [],
        customSlides: weekCustomSlides()
      });
    }
    return LD.buildProjectSlides({
      title: d.title || state.title,
      oneLiner: d.oneLiner || '',
      weekKey: d.weekKey || state.weekKey,
      members: d.members || [],
      boardCards: d.boardCards || [],
      metric: d.metric || null,
      summary: d.summary || null,
      customSlides: weekCustomSlides()
    });
  }

  function writeLiveState(patch){
    if (!db || !state.pid || !canControlDeck()) return Promise.resolve();
    var cur = state.liveState || {};
    var nextActive = patch.active !== undefined ? !!patch.active : true;
    var nextMode = patch.mode || state.deckMode || 'project';
    var nextIdx = Math.max(0, Math.round(patch.slideIndex !== undefined ? patch.slideIndex : state.localSlide));
    var prevMode = state.deckMode;
    state.deckMode = nextMode;
    var upNext = nextActive ? LD.upNextMember(currentSlides(), nextIdx) : null;
    state.deckMode = prevMode;
    var next = {
      active: nextActive,
      mode: nextMode,
      weekKey: patch.weekKey || state.weekKey || '',
      slideIndex: nextIdx,
      presenter: patch.presenter || cur.presenter || { email: myEmail(), name: myName() },
      upNext: upNext,
      timerEndsAt: patch.timerEndsAt !== undefined ? Number(patch.timerEndsAt) : Number(cur.timerEndsAt || 0),
      updatedAt: Date.now()
    };
    return liveStateRef().set(next).catch(function(err){
      console.error('[BOLD LiveSlides] sync write failed', err);
      state.error = 'Couldn’t sync slide state — try again.';
      draw();
    });
  }

  function takePresenter(){
    var starting = !(state.liveState && state.liveState.active);
    var proceed = starting && window.BOLD && BOLD.confirmAction
      ? BOLD.confirmAction({
          title: 'Start live slides?',
          go: 'Start live slides',
          effects: [
            'Sync every teammate viewing this project to your current slide',
            'Notify each member in BOLD.OS Inbox (and Slack ping) one slide before their turn'
          ]
        })
      : Promise.resolve(true);
    return proceed.then(function(ok){
      if (!ok) return;
      state.following = true;
      return writeLiveState({
        active: true,
        mode: state.deckMode,
        weekKey: state.weekKey,
        slideIndex: state.localSlide,
        presenter: { email: myEmail(), name: myName() }
      });
    });
  }
  function handPresenterTo(email, name){
    if (!email) return;
    return writeLiveState({
      active: true,
      mode: state.deckMode,
      weekKey: state.weekKey,
      slideIndex: state.localSlide,
      presenter: { email: lower(email), name: name || lower(email).split('@')[0] }
    });
  }
  function endLiveSession(){
    return writeLiveState({ active: false, timerEndsAt: 0 });
  }
  function goToSlide(idx){
    var slides = currentSlides();
    var clamped = LD.clampSlideIndex(idx, slides.length);
    state.localSlide = clamped;
    if (isLivePresenter()) writeLiveState({ slideIndex: clamped });
    else if (state.liveState && state.liveState.active) state.following = false;
    renderPresent();
  }

  function refBadges(refs){
    return (refs || []).map(function(r){ return '<span class="ls-ref">' + esc(r) + '</span>'; }).join('');
  }
  function mdHtml(text){
    if (window.BoldMarkdown && BoldMarkdown.render) return '<div class="ls-slide-md">' + BoldMarkdown.render(String(text || '')) + '</div>';
    return '<div class="ls-slide-md"><p>' + esc(text || '').replace(/\n/g, '<br>') + '</p></div>';
  }
  function fmtHours(h){
    var x = Math.round((Number(h) || 0) * 10) / 10;
    return (x % 1 === 0 ? String(x) : x.toFixed(1)) + 'h';
  }

  function saveToPresentations(){
    if (!db || !state.pid || !canControlDeck()) return;
    var url = location.origin + location.pathname + '#id=' + encodeURIComponent(state.cardId || state.pid) +
      (state.boardId ? '&board=' + encodeURIComponent(state.boardId) : '') +
      '&tab=slides&week=' + encodeURIComponent(state.weekKey) + '&present=1';
    var today = new Date().toISOString().slice(0, 10);
    var label = state.deckMode === 'pan' ? 'Pan 5-min meeting' : 'Weekly project meeting';
    state.busy = true; state.error = ''; state.status = 'Saving to Presentations…'; draw();
    wsRef().collection('presentations').add({
      title: (state.deckMode === 'pan' ? 'Pan 5-min summary' : 'Weekly meeting slides') + ' (' + state.weekKey + ')',
      type: 'research-talk',
      date: today,
      presenter: myName(),
      occasion: { kind: 'other', id: '', label: label, sessionSlug: '', sessionTitle: '', talkSlug: '', talkTitle: '' },
      slidesUrl: url,
      recordingUrl: '',
      by: { email: myEmail(), name: myName() },
      at: Date.now()
    }).then(function(){
      state.busy = false;
      state.status = 'Saved this week’s BOLD.OS slides to Overview › Meetings › Presentations.';
      draw();
    }).catch(function(err){
      console.error('[BOLD LiveSlides] save failed', err);
      state.busy = false; state.status = ''; state.error = 'Couldn’t save to Presentations.'; draw();
    });
  }

  // ---------- Slide Content Renderer ----------
  function renderSlideContent(slide){
    var d = state.data || {}, cards = d.boardCards || [], sum = d.summary, met = d.metric;
    var doneCards = cards.filter(function(c){ return c.column === 'done'; });
    var reviewCards = cards.filter(function(c){ return c.column === 'review'; });
    var doingCards = cards.filter(function(c){ return c.column === 'doing'; });

    if (slide.kind === 'team_overall') {
      var tot = (met && met.totals) || null;
      return '<p class="ls-sub" style="text-transform:uppercase;letter-spacing:.08em">' + esc(d.weekKey) + ' · Project Weekly Meeting</p>' +
        '<h2>' + esc(d.title || state.title) + '</h2>' +
        ((sum && sum.teamOverall && sum.teamOverall.headline) || d.oneLiner
          ? '<p class="ls-headline">' + esc((sum && sum.teamOverall && sum.teamOverall.headline) || d.oneLiner) + '</p>' : '') +
        '<div class="ls-section"><div class="ls-kpis">' +
          '<div class="ls-kpi"><div class="ls-kpi-label">Team</div><div class="ls-kpi-val">' + ((d.members && d.members.length) || 0) + ' members</div><div class="ls-kpi-note">' + esc(fmtHours(d.committedHours || 0)) + '/wk committed</div></div>' +
          (tot ? '<div class="ls-kpi"><div class="ls-kpi-label">Staffing Observed</div><div class="ls-kpi-val">' + (tot.staffingDeliveryPct || 0) + '%</div><div class="ls-kpi-note">' + (tot.observedFte || 0).toFixed(2) + ' / ' + (tot.committedFte || 0).toFixed(2) + ' FTE</div></div>' : '') +
          '<div class="ls-kpi"><div class="ls-kpi-label">Board Done (14d)</div><div class="ls-kpi-val">' + doneCards.length + '</div><div class="ls-kpi-note">' + reviewCards.length + ' waiting review · ' + doingCards.length + ' in progress</div></div>' +
        '</div></div>' +
        (sum && sum.teamOverall && sum.teamOverall.highlights && sum.teamOverall.highlights.length
          ? '<div class="ls-section"><h3>Key Highlights</h3><ul class="ls-list">' + sum.teamOverall.highlights.map(function(h){ return '<li>' + esc(h.text) + refBadges(h.refs) + '</li>'; }).join('') + '</ul></div>'
          : doneCards.length
            ? '<div class="ls-section"><h3>Recently Completed on Board</h3><ul class="ls-list">' + doneCards.slice(0, 6).map(function(c){ return '<li>' + esc(c.title) + '</li>'; }).join('') + '</ul></div>'
            : '');
    }

    if (slide.kind === 'member') {
      var sm = slide.summaryMember, mm = slide.metricMember;
      var isMySlide = lower(slide.email) === myEmail();
      var presenter = isLivePresenter();
      var handoffBtn = '';
      if (canControlDeck()) {
        if (isMySlide && !presenter) {
          handoffBtn = '<button type="button" class="btn-box is-primary" id="lsTakeMySlide">Take presenter (my slide)</button>';
        } else if (presenter && !isMySlide) {
          handoffBtn = '<button type="button" class="btn-box" id="lsHandToMember" data-email="' + esc(slide.email) + '" data-name="' + esc(slide.name) + '">Hand presenter to ' + esc(slide.name.split(' ')[0]) + '</button>';
        }
      }
      var myDone = (slide.cards || []).filter(function(c){ return c.column === 'done'; });
      var myOpen = (slide.cards || []).filter(function(c){ return c.column !== 'done'; });
      return '<div style="display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:12px">' +
          '<div><p class="ls-sub" style="text-transform:uppercase;letter-spacing:.08em">' + esc((slide.roles || []).join(' · ') || 'Team member') + '</p>' +
          '<h2>' + esc(slide.name) + '</h2></div>' + handoffBtn +
        '</div>' +
        '<div class="ls-section"><div class="ls-kpis">' +
          '<div class="ls-kpi"><div class="ls-kpi-label">Commitment</div><div class="ls-kpi-val">' + esc(fmtHours(slide.committedHours || 0)) + '/wk</div>' +
            (mm ? '<div class="ls-kpi-note">' + esc(fmtHours(mm.observedHours || 0)) + ' observed</div>' : '') + '</div>' +
          '<div class="ls-kpi"><div class="ls-kpi-label">Board Cards</div><div class="ls-kpi-val">' + myDone.length + ' done</div><div class="ls-kpi-note">' + myOpen.length + ' active</div></div>' +
        '</div></div>' +
        (sm ? '<div class="ls-section"><h3>Weekly Summary</h3><p class="ls-headline" style="font-size:18px">' + esc(sm.summary || '') + '</p>' +
          ((sm.accomplishments || []).length ? '<ul class="ls-list">' + sm.accomplishments.map(function(a){ return '<li>' + esc(a.text) + refBadges(a.refs) + '</li>'; }).join('') + '</ul>' : '') + '</div>' : '') +
        (myDone.length || myOpen.length ? '<div class="ls-section"><h3>Board Work</h3><ul class="ls-list">' +
          myDone.map(function(c){ return '<li><strong>Done:</strong> ' + esc(c.title) + '</li>'; }).join('') +
          myOpen.map(function(c){ return '<li>' + esc(c.column === 'review' ? 'In review: ' : 'In progress: ') + esc(c.title) + '</li>'; }).join('') +
        '</ul></div>' : '') +
        (slide.notes || []).map(function(n){
          return '<div class="ls-section"><h3>' + esc(n.title) + '</h3>' + mdHtml(n.body) + '</div>';
        }).join('') +
        (!sm && !myDone.length && !myOpen.length && !(slide.notes || []).length
          ? '<div class="ls-section"><p class="ls-sub">No weekly notes or board cards added yet. Use <strong>+ Add slide / note</strong> on the Slides tab to drop in plots or updates before the meeting.</p></div>' : '');
    }

    if (slide.kind === 'custom') {
      var cs = slide.slide || {};
      return '<p class="ls-sub">Added by ' + esc((cs.by && cs.by.name) || 'Member') + '</p>' +
        '<h2>' + esc(cs.title || 'Slide') + '</h2>' +
        '<div class="ls-section">' + mdHtml(cs.body || '') + '</div>';
    }

    if (slide.kind === 'pan_overview') {
      var lps = slide.linkedProjects || [];
      var totalComm = lps.reduce(function(a, p){ return a + (p.committedHours || 0); }, 0);
      var totalDone = lps.reduce(function(a, p){ return a + (p.boardCards || []).filter(function(c){ return c.column === 'done'; }).length; }, 0);
      return '<p class="ls-sub" style="text-transform:uppercase;letter-spacing:.08em">5-Minute Pan Summary · ' + esc(d.weekKey) + '</p>' +
        '<h2>' + esc(d.title || state.title) + '</h2>' +
        (d.oneLiner ? '<p class="ls-headline">' + esc(d.oneLiner) + '</p>' : '') +
        (lps.length ? '<div class="ls-section"><div class="ls-kpis">' +
          '<div class="ls-kpi"><div class="ls-kpi-label">Linked Projects</div><div class="ls-kpi-val">' + lps.length + '</div></div>' +
          '<div class="ls-kpi"><div class="ls-kpi-label">Total Committed</div><div class="ls-kpi-val">' + esc(fmtHours(totalComm)) + '/wk</div><div class="ls-kpi-note">' + (totalComm / 40).toFixed(2) + ' FTE</div></div>' +
          '<div class="ls-kpi"><div class="ls-kpi-label">Board Done (14d)</div><div class="ls-kpi-val">' + totalDone + '</div></div>' +
        '</div></div><div class="ls-section"><h3>Sub-Projects in This Pan Meeting</h3><ul class="ls-list">' + lps.map(function(p){
          return '<li><strong>' + esc(p.title) + '</strong> — ' + ((p.members && p.members.length) || 0) + ' members · ' + esc(fmtHours(p.committedHours || 0)) + '/wk committed' +
            (p.summary && p.summary.teamOverall && p.summary.teamOverall.headline ? '<div class="ls-sub" style="margin-top:2px">' + esc(p.summary.teamOverall.headline) + '</div>' : '') + '</li>';
        }).join('') + '</ul></div>'
          : '<div class="ls-section"><p class="ls-sub">Use this compact 5-minute deck for pan-lab updates. Link sub-projects on a pan-project to auto-populate 1-minute digests for each one.</p></div>');
    }

    if (slide.kind === 'pan_project') {
      var lp = slide.project || {}, ls = lp.summary && lp.summary.teamOverall;
      var lpDone = (lp.boardCards || []).filter(function(c){ return c.column === 'done'; });
      var lpRev = (lp.boardCards || []).filter(function(c){ return c.column === 'review'; });
      return '<p class="ls-sub" style="text-transform:uppercase;letter-spacing:.08em">1-Minute Sub-Project Digest · ' + esc(d.weekKey) + '</p>' +
        '<h2>' + esc(lp.title || 'Project') + '</h2>' +
        (ls && ls.headline ? '<p class="ls-headline">' + esc(ls.headline) + '</p>' : lp.oneLiner ? '<p class="ls-headline">' + esc(lp.oneLiner) + '</p>' : '') +
        '<div class="ls-section"><div class="ls-kpis">' +
          '<div class="ls-kpi"><div class="ls-kpi-label">Team</div><div class="ls-kpi-val">' + ((lp.members && lp.members.length) || 0) + ' members</div><div class="ls-kpi-note">' + esc(fmtHours(lp.committedHours || 0)) + '/wk</div></div>' +
          '<div class="ls-kpi"><div class="ls-kpi-label">Board Progress</div><div class="ls-kpi-val">' + lpDone.length + ' done</div><div class="ls-kpi-note">' + lpRev.length + ' waiting review</div></div>' +
        '</div></div>' +
        (ls && ls.highlights && ls.highlights.length
          ? '<div class="ls-section"><h3>Highlights</h3><ul class="ls-list">' + ls.highlights.slice(0, 4).map(function(h){ return '<li>' + esc(h.text) + refBadges(h.refs) + '</li>'; }).join('') + '</ul></div>'
          : lpDone.length
            ? '<div class="ls-section"><h3>Completed Recently</h3><ul class="ls-list">' + lpDone.slice(0, 5).map(function(c){ return '<li>' + esc(c.title) + '</li>'; }).join('') + '</ul></div>'
            : '');
    }

    // Open Work & Blockers
    var openItems = [];
    if (slide.kind === 'pan_attention' && slide.linkedProjects && slide.linkedProjects.length) {
      slide.linkedProjects.forEach(function(lp){
        (lp.boardCards || []).filter(function(c){ return c.column === 'review'; }).forEach(function(c){
          openItems.push('[' + lp.title + '] Waiting for review: ' + c.title);
        });
        ((lp.summary && lp.summary.teamOverall && lp.summary.teamOverall.attention) || []).forEach(function(a){
          openItems.push('[' + lp.title + '] ' + a.text);
        });
      });
    } else {
      reviewCards.forEach(function(c){ openItems.push('Waiting for review: ' + c.title); });
      doingCards.forEach(function(c){ openItems.push('In progress: ' + c.title); });
      ((sum && sum.teamOverall && sum.teamOverall.attention) || []).forEach(function(a){ openItems.push(a.text); });
    }
    return '<h2>' + (slide.kind === 'pan_attention' ? 'Cross-Project Blockers & Decisions' : 'Open Work & Discussion') + '</h2>' +
      '<div class="ls-section">' + (openItems.length
        ? '<ul class="ls-list">' + openItems.slice(0, 12).map(function(t){ return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>'
        : '<p class="ls-sub">No open blockers or cards waiting for review.</p>') + '</div>';
  }

  // ---------- Full-Screen Live Synchronized Slideshow ----------
  function renderPresent(){
    if (!state.presentOpen) {
      stopHeartbeat();
      stopCountdown();
      if (presentEl) { presentEl.remove(); presentEl = null; }
      if (keyHandler) { window.removeEventListener('keydown', keyHandler); keyHandler = null; }
      return;
    }
    var slides = currentSlides();
    var live = state.liveState && state.liveState.active ? state.liveState : null;
    var presenter = isLivePresenter();
    if (live && state.following && !presenter) state.localSlide = LD.clampSlideIndex(live.slideIndex, slides.length);
    else state.localSlide = LD.clampSlideIndex(state.localSlide, slides.length);

    var s = slides[state.localSlide];
    var watchers = LD.activeViewers(state.viewersRaw, live && live.presenter && live.presenter.email, Date.now());
    var watcherNames = watchers.map(function(v){ return v.name + (v.isPresenter ? ' (presenting)' : ''); }).join(', ');

    var handoffPeople = {};
    watchers.forEach(function(v){ if (v.email !== myEmail()) handoffPeople[v.email] = v.name; });
    ((state.data && state.data.members) || []).forEach(function(m){
      if (m.email !== myEmail() && !handoffPeople[m.email]) handoffPeople[m.email] = m.name || m.email;
    });

    if (!presentEl) {
      presentEl = document.createElement('div');
      presentEl.className = 'ls-present';
      document.body.appendChild(presentEl);
      startHeartbeat();
      startCountdown();
    }

    var presenterBar = live
      ? '<span class="ls-present-live" title="' + esc(watcherNames || 'Live session') + '"><span class="ls-live-dot"></span>' +
          (presenter ? 'You are presenting' : 'Presenting: ' + esc((live.presenter && live.presenter.name) || 'Member')) +
          ' · ' + Math.max(1, watchers.length) + ' watching</span>' +
          (presenter && live.upNext && live.upNext.name ? '<span class="ls-upnext-pill">Up next: ' + esc(live.upNext.name) + ' (notified)</span>' : '')
      : '<span class="ls-sub">Not live yet — take presenter so everyone’s slides move with yours</span>';

    var timerHtml = '';
    if (state.deckMode === 'pan') {
      var cd = LD.formatCountdown(live && live.timerEndsAt, Date.now());
      timerHtml = '<span id="lsPanTimer" class="ls-timer' + (cd.charAt(0) === '+' ? ' is-over' : '') + '">' + esc(cd) + '</span>' +
        (presenter ? '<button type="button" class="ls-pill" id="lsStartTimer">' + (live && live.timerEndsAt ? 'Reset 5:00' : 'Start 5:00') + '</button>' : '');
    }

    var roleControls = '';
    if (presenter) {
      var opts = Object.keys(handoffPeople).map(function(e){
        return '<option value="' + esc(e) + '">' + esc(handoffPeople[e]) + '</option>';
      }).join('');
      roleControls = (opts ? '<select class="ls-select" id="lsPassSelect" aria-label="Pass presenter"><option value="">Pass presenter…</option>' + opts + '</select>' : '') +
        '<button type="button" class="ls-pill" id="lsModeToggle">' + (state.deckMode === 'pan' ? 'Project deck' : '5-min Pan') + '</button>' +
        '<button type="button" class="btn-box" id="lsEndLive">End live</button>';
    } else {
      roleControls = (live ? '<button type="button" class="ls-pill' + (state.following ? ' is-active' : '') + '" id="lsFollowToggle">' + (state.following ? 'Following live' : 'Sync to presenter') + '</button>' : '') +
        '<button type="button" class="btn-box is-primary" id="lsTakePresenter"' + (canControlDeck() ? '' : ' disabled title="Only project members, PIs and admins can present"') + '>Take presenter</button>';
    }

    var isMeUpNext = !!(live && live.upNext && lower(live.upNext.email) === myEmail() && !presenter);
    var upNextBannerHtml = isMeUpNext
      ? '<div class="ls-upnext-banner" role="alert">' +
          '<span><strong>You’re up next!</strong> Your slide is right after this one.</span>' +
          '<button type="button" class="btn-box is-primary" id="lsTakeUpNext">Take presenter when ready</button>' +
        '</div>'
      : '';

    presentEl.innerHTML =
      '<div class="ls-present-bar">' +
        '<div class="ls-controls">' + presenterBar + timerHtml + '</div>' +
        '<div class="ls-controls">' +
          roleControls +
          (state.data && state.data.meetUrl ? '<a class="btn-box" href="' + esc(state.data.meetUrl) + '" target="_blank" rel="noopener">Open Meet ↗</a>' : '') +
          '<button type="button" class="btn-box" id="lsPrev"' + (state.localSlide === 0 ? ' disabled' : '') + '>←</button>' +
          '<span class="ls-sub" style="font-variant-numeric:tabular-nums">' + (state.localSlide + 1) + '/' + slides.length + '</span>' +
          '<button type="button" class="btn-box" id="lsNext"' + (state.localSlide >= slides.length - 1 ? ' disabled' : '') + '>→</button>' +
          '<button type="button" class="btn-box" id="lsClose">Exit</button>' +
        '</div>' +
      '</div>' +
      upNextBannerHtml +
      '<div class="ls-present-body">' + renderSlideContent(s) + '</div>' +
      '<div class="ls-slide-strip">' + slides.map(function(sl, idx){
        var isHere = idx === state.localSlide;
        var isPresHere = live && idx === live.slideIndex;
        return '<button type="button" class="ls-slide-tab' + (isHere ? ' is-active' : '') + (isPresHere ? ' is-presenter-here' : '') + '" data-slide-idx="' + idx + '">' +
          (idx + 1) + '. ' + esc(sl.title) + '</button>';
      }).join('') + '</div>';

    presentEl.querySelector('#lsPrev').onclick = function(){ goToSlide(state.localSlide - 1); };
    presentEl.querySelector('#lsNext').onclick = function(){ goToSlide(state.localSlide + 1); };
    presentEl.querySelector('#lsClose').onclick = function(){ state.presentOpen = false; renderPresent(); };
    presentEl.querySelectorAll('[data-slide-idx]').forEach(function(b){
      b.onclick = function(){ goToSlide(Number(b.getAttribute('data-slide-idx'))); };
    });

    var takeBtn = presentEl.querySelector('#lsTakePresenter');
    if (takeBtn && !takeBtn.disabled) takeBtn.onclick = takePresenter;
    var takeUpNext = presentEl.querySelector('#lsTakeUpNext');
    if (takeUpNext) takeUpNext.onclick = function(){
      state.localSlide = (live && live.upNext && live.upNext.slideIndex) || state.localSlide;
      takePresenter();
    };
    var takeMine = presentEl.querySelector('#lsTakeMySlide');
    if (takeMine) takeMine.onclick = takePresenter;
    var handBtn = presentEl.querySelector('#lsHandToMember');
    if (handBtn) handBtn.onclick = function(){ handPresenterTo(handBtn.getAttribute('data-email'), handBtn.getAttribute('data-name')); };
    var passSel = presentEl.querySelector('#lsPassSelect');
    if (passSel) passSel.onchange = function(){ if (passSel.value) handPresenterTo(passSel.value, handoffPeople[passSel.value]); };
    var followBtn = presentEl.querySelector('#lsFollowToggle');
    if (followBtn) followBtn.onclick = function(){
      state.following = !state.following;
      if (state.following && live) state.localSlide = live.slideIndex || 0;
      renderPresent();
    };
    var endBtn = presentEl.querySelector('#lsEndLive');
    if (endBtn) endBtn.onclick = endLiveSession;
    var modeBtn = presentEl.querySelector('#lsModeToggle');
    if (modeBtn) modeBtn.onclick = function(){
      state.deckMode = state.deckMode === 'pan' ? 'project' : 'pan';
      state.localSlide = 0;
      writeLiveState({ mode: state.deckMode, slideIndex: 0 });
    };
    var timerBtn = presentEl.querySelector('#lsStartTimer');
    if (timerBtn) timerBtn.onclick = function(){ writeLiveState({ timerEndsAt: Date.now() + LD.PAN_TIMER_MS }); };

    if (!keyHandler) {
      keyHandler = function(e){
        if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
        if (e.key === 'Escape') { state.presentOpen = false; renderPresent(); }
        else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); goToSlide(state.localSlide + 1); }
        else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); goToSlide(state.localSlide - 1); }
      };
      window.addEventListener('keydown', keyHandler);
    }
  }

  // ---------- Custom Slide Editor & Tab View ----------
  function slideFormHtml(){
    var s = state.editingSlide;
    if (!s) return '';
    var members = (state.data && state.data.members) || [];
    return '<form class="event-form ls-section" id="lsSlideForm">' +
      '<div class="ls-head"><h3>' + (s.id ? 'Edit slide / note' : 'Add slide or weekly note') + '</h3></div>' +
      '<label>Where it appears <select id="lsSlideKind" class="ls-select">' +
        '<option value="member_note"' + (s.kind === 'member_note' ? ' selected' : '') + '>On a member’s weekly slide (plots, notes, links)</option>' +
        '<option value="custom_slide"' + (s.kind === 'custom_slide' ? ' selected' : '') + '>As a standalone slide in the deck</option>' +
      '</select></label>' +
      '<label id="lsSlideForWrap"' + (s.kind === 'custom_slide' ? ' hidden' : '') + '>Member slide <select id="lsSlideFor" class="ls-select">' +
        (members.length ? members : [{ email: myEmail(), name: myName() }]).map(function(m){
          return '<option value="' + esc(m.email) + '"' + (lower(s.forEmail || myEmail()) === m.email ? ' selected' : '') + '>' + esc(m.name || m.email) + '</option>';
        }).join('') +
      '</select></label>' +
      '<label>Slide title <input type="text" id="lsSlideTitle" maxlength="200" required value="' + esc(s.title || '') + '" placeholder="e.g. Ablation results plot"></label>' +
      '<label>Content (Markdown &amp; images) <textarea class="md-field" id="lsSlideBody" rows="6" maxlength="20000" placeholder="Bullet points, equations, or paste/drop an image…">' + esc(s.body || '') + '</textarea></label>' +
      '<div class="event-form-actions">' +
        '<button type="submit" class="btn-box is-primary">Save slide</button>' +
        '<button type="button" class="btn-box" id="lsSlideCancel">Cancel</button>' +
      '</div>' +
    '</form>';
  }

  function renderHtml(){
    if (state.loading && !state.data) return '<p class="detail-muted">Loading live meeting slides…</p>';
    if (state.error && !state.data) return '<p class="ls-status is-err">' + esc(state.error) + '</p>';
    var d = state.data;
    if (!d) return '';

    var weeks = d.availableWeeks || [d.weekKey];
    var noMember = canControlDeck() ? '' : 'Only project members, PIs and admins can do this';
    var live = state.liveState && state.liveState.active ? state.liveState : null;
    var watchers = LD.activeViewers(state.viewersRaw, live && live.presenter && live.presenter.email, Date.now());
    var slides = currentSlides();
    var customList = weekCustomSlides();

    var out = '<div class="ls-wrap">';
    if (live) {
      out += '<div class="ls-live-banner">' +
        '<span class="ls-present-live"><span class="ls-live-dot"></span>Live meeting in progress · Presenting: ' + esc((live.presenter && live.presenter.name) || 'Member') +
        (watchers.length ? ' · ' + watchers.length + ' watching' : '') + '</span>' +
        '<div class="ls-controls">' +
          '<button type="button" class="btn-box is-primary" id="lsJoinLive">Join live slides</button>' +
          (d.meetUrl ? '<a class="btn-box" href="' + esc(d.meetUrl) + '" target="_blank" rel="noopener">Open Meet ↗</a>' : '') +
        '</div></div>';
    }

    out += '<div class="ls-toolbar">' +
      '<div class="ls-controls">' +
        '<select class="ls-select" id="lsWeekSel" aria-label="Week">' + weeks.map(function(w){
          return '<option value="' + esc(w) + '"' + (w === d.weekKey ? ' selected' : '') + '>' + esc(w + (w === d.currentWeekKey ? ' (This week)' : '')) + '</option>';
        }).join('') + '</select>' +
        '<button type="button" class="ls-pill' + (state.deckMode === 'project' ? ' is-active' : '') + '" data-ls-deck="project">Project meeting</button>' +
        '<button type="button" class="ls-pill' + (state.deckMode === 'pan' ? ' is-active' : '') + '" data-ls-deck="pan">5-min Pan summary</button>' +
      '</div>' +
      '<div class="ls-controls">' +
        '<button type="button" class="btn-box is-primary" id="lsPresent">' + (live ? 'Join live slides' : 'Start live slides') + '</button>' +
        '<button type="button" class="btn-box" id="lsAddSlide"' + (noMember ? ' disabled title="' + esc(noMember) + '"' : '') + '>+ Add slide / note</button>' +
        '<button type="button" class="btn-box" id="lsSavePres"' + (noMember || state.busy ? ' disabled title="' + esc(noMember || 'Working…') + '"' : '') + '>Save to Presentations</button>' +
      '</div></div>';

    if (state.status) out += '<p class="ls-status">' + esc(state.status) + '</p>';
    if (state.error) out += '<p class="ls-status is-err">' + esc(state.error) + '</p>';
    if (state.editingSlide) out += slideFormHtml();

    if (customList.length) {
      out += '<section class="ls-section">' +
        '<div class="ls-head"><h3>Added Slides &amp; Member Notes (' + esc(d.weekKey) + ')</h3><span class="ls-sub">' + customList.length + ' in this week’s deck</span></div>' +
        '<ul class="ls-custom-list">' + customList.map(function(cs){
          var canDel = canControlDeck() || (cs.by && lower(cs.by.email) === myEmail());
          return '<li class="ls-custom-item"><div><strong>' + esc(cs.title) + '</strong> <span class="ls-sub" style="margin-left:6px">' +
            (cs.kind === 'member_note' ? 'on ' + esc(cs.forEmail) + '’s slide' : 'standalone slide') + ' · by ' + esc((cs.by && cs.by.name) || '') + '</span></div>' +
            '<div class="ls-controls">' +
              '<button type="button" class="btn-text ls-edit-slide" data-sid="' + esc(cs.id) + '"' + (canDel ? '' : ' disabled') + '>Edit</button>' +
              '<button type="button" class="btn-text danger ls-del-slide" data-sid="' + esc(cs.id) + '"' + (canDel ? '' : ' disabled') + '>Remove</button>' +
            '</div></li>';
        }).join('') + '</ul></section>';
    }

    out += '<section class="ls-section">' +
      '<div class="ls-head"><div><h3>Deck Outline (' + slides.length + ' slides)</h3>' +
      '<p class="ls-sub">No screen sharing needed — whoever takes presenter moves everyone’s slides in real time, and the next speaker is alerted automatically.</p></div></div>' +
      '<div class="ls-outline">' + slides.map(function(sl, i){
        return '<button type="button" class="ls-outline-card" data-open-idx="' + i + '">' +
          '<div class="ls-outline-num">Slide ' + (i + 1) + '</div>' +
          '<div class="ls-outline-title">' + esc(sl.title) + '</div>' +
        '</button>';
      }).join('') + '</div></section>';

    out += '</div>';
    return out;
  }

  function openPresent(autoStart, startIdx){
    state.presentOpen = true;
    state.following = startIdx === undefined;
    if (state.liveState && state.liveState.active && startIdx === undefined) {
      if (state.liveState.mode) state.deckMode = state.liveState.mode;
      state.localSlide = state.liveState.slideIndex || 0;
    } else {
      state.localSlide = startIdx !== undefined ? startIdx : 0;
      if (autoStart && canControlDeck()) takePresenter();
    }
    renderPresent();
  }

  function draw(){
    if (!mountEl) return;
    mountEl.innerHTML = renderHtml();
    var sel = mountEl.querySelector('#lsWeekSel');
    if (sel) sel.addEventListener('change', function(){ load(state.pid, state.title, sel.value, false); });
    mountEl.querySelectorAll('[data-ls-deck]').forEach(function(b){
      b.addEventListener('click', function(){ state.deckMode = b.getAttribute('data-ls-deck'); draw(); });
    });
    var presentBtn = mountEl.querySelector('#lsPresent');
    if (presentBtn) presentBtn.addEventListener('click', function(){ openPresent(!(state.liveState && state.liveState.active)); });
    var joinBtn = mountEl.querySelector('#lsJoinLive');
    if (joinBtn) joinBtn.addEventListener('click', function(){ openPresent(false); });
    mountEl.querySelectorAll('[data-open-idx]').forEach(function(b){
      b.addEventListener('click', function(){ openPresent(false, Number(b.getAttribute('data-open-idx'))); });
    });

    var addBtn = mountEl.querySelector('#lsAddSlide');
    if (addBtn && !addBtn.disabled) addBtn.addEventListener('click', function(){
      state.editingSlide = { kind: 'member_note', forEmail: myEmail(), title: '', body: '' };
      draw();
    });
    var savePresBtn = mountEl.querySelector('#lsSavePres');
    if (savePresBtn && !savePresBtn.disabled) savePresBtn.addEventListener('click', saveToPresentations);

    mountEl.querySelectorAll('.ls-edit-slide').forEach(function(b){
      b.addEventListener('click', function(){
        var sid = b.getAttribute('data-sid');
        var found = state.customSlides.filter(function(x){ return x.id === sid; })[0];
        if (found) { state.editingSlide = Object.assign({}, found); draw(); }
      });
    });
    mountEl.querySelectorAll('.ls-del-slide').forEach(function(b){
      b.addEventListener('click', function(){
        wsRef().collection('deckSlides').doc(b.getAttribute('data-sid')).delete().catch(function(){
          state.error = 'Couldn’t remove that slide.'; draw();
        });
      });
    });

    var form = mountEl.querySelector('#lsSlideForm');
    if (form) {
      var kindSel = form.querySelector('#lsSlideKind');
      var forWrap = form.querySelector('#lsSlideForWrap');
      kindSel.addEventListener('change', function(){ forWrap.hidden = kindSel.value === 'custom_slide'; });
      form.querySelector('#lsSlideCancel').addEventListener('click', function(){ state.editingSlide = null; draw(); });
      if (window.BoldMdField && BoldMdField.mount) BoldMdField.mount(form);
      form.addEventListener('submit', function(e){
        e.preventDefault();
        var s = state.editingSlide;
        var kind = kindSel.value === 'custom_slide' ? 'custom_slide' : 'member_note';
        var payload = {
          weekKey: state.weekKey,
          kind: kind,
          forEmail: kind === 'member_note' ? lower(form.querySelector('#lsSlideFor').value) : '',
          title: form.querySelector('#lsSlideTitle').value.trim().slice(0, 200),
          body: form.querySelector('#lsSlideBody').value.trim().slice(0, 20000),
          order: s.order || (weekCustomSlides().length + 1) * 10,
          by: s.by || { email: myEmail(), name: myName() },
          at: s.at || Date.now(),
          updatedAt: Date.now()
        };
        if (!payload.title) return;
        var p = s.id ? wsRef().collection('deckSlides').doc(s.id).set(payload) : wsRef().collection('deckSlides').add(payload);
        p.then(function(){ state.editingSlide = null; state.status = 'Slide saved.'; draw(); })
          .catch(function(){ state.error = 'Couldn’t save slide.'; draw(); });
      });
    }
  }

  function load(pid, title, weekKey, autoOpen){
    state.pid = pid;
    state.title = title || 'Project';
    state.weekKey = weekKey || '';
    state.loading = true;
    state.error = '';
    state.status = '';
    draw();
    callLiveDeck({ pid: pid, weekKey: weekKey || undefined }).then(function(res){
      state.loading = false;
      state.data = res;
      state.weekKey = res.weekKey;
      if (!state.liveState || !state.liveState.active) state.deckMode = res.isPan ? 'pan' : 'project';
      draw();
      if (autoOpen) openPresent(false);
    }).catch(function(err){
      state.loading = false;
      state.error = (err && err.message) || 'Could not load live slides.';
      draw();
    });
  }

  function mount(el, opts){
    mountEl = el;
    if (!el || !opts || !opts.pid) return;
    db = opts.db || db;
    me = opts.me || me;
    state.cardId = opts.cardId || state.cardId;
    state.boardId = opts.boardId || state.boardId;
    var hashWeek = (location.hash.match(/[#&]week=([^&]+)/) || [])[1] || '';
    var wantPresent = /[#&]present=1(&|$)/.test(location.hash);
    if (state.pid !== opts.pid) {
      startLiveSubs(opts.pid);
      load(opts.pid, opts.title, decodeURIComponent(hashWeek), wantPresent);
    } else if (state.data) {
      draw();
      if (wantPresent && !state.presentOpen) openPresent(false);
    }
  }

  function stop(){
    mountEl = null;
    if (state.presentOpen) { state.presentOpen = false; renderPresent(); }
  }

  window.addEventListener('beforeunload', stopHeartbeat);
  window.ProjectLiveSlides = { mount: mount, stop: stop };
})();
