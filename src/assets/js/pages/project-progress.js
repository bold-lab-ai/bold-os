// A project's Progress tab (project.html#id=…&tab=progress):
// automatic GitHub + token + meeting-hours staffing reality, per-member weekly contribution
// histogram, grounded meeting summary, Slack sharing (with BOLD.confirmAction), and Present Mode.
(function(){
  'use strict';
  var esc = BOLD.escapeHtml;
  var WM = window.BoldWorkMetrics;
  var Charts = window.BoldWorkCharts;

  var state = {
    pid: '',
    title: '',
    weekKey: '',
    viewMode: 'week',    // 'week' | '4wk'
    metricMode: 'hours', // 'hours' | 'tokens' | 'github'
    data: null,
    loading: false,
    busy: false,
    error: '',
    status: '',
    presentOpen: false,
    presentSlide: 0
  };
  var mountEl = null;
  var presentEl = null;
  var keyHandler = null;

  function callProgress(payload){
    return firebase.app().functions('europe-west2').httpsCallable('projectProgress')(payload).then(function(r){ return r.data; });
  }

  function avgMetricFromRecent(recent){
    if (!recent || !recent.length) return state.data && state.data.metric;
    var n = recent.length;
    var first = recent[0];
    var outMembers = {};
    recent.forEach(function(w){
      Object.keys(w.members || {}).forEach(function(email){
        var m = w.members[email];
        if (!outMembers[email]) {
          outMembers[email] = {
            name: m.name, roles: m.roles || [], committedHours: m.committedHours || 0,
            observedHours: 0, meetingHours: 0, activeDays: 0,
            github: { commits: 0, prsMerged: 0, prsReviewed: 0, linesAdded: 0, linesDeleted: 0 },
            tokens: { effective: 0 }, telemetry: m.telemetry || {}
          };
        }
        var t = outMembers[email];
        t.observedHours += (m.observedHours || 0) / n;
        t.meetingHours += (m.meetingHours || 0) / n;
        t.activeDays += (m.activeDays || 0) / n;
        t.github.commits += ((m.github && m.github.commits) || 0) / n;
        t.github.prsMerged += ((m.github && m.github.prsMerged) || 0) / n;
        t.github.prsReviewed += ((m.github && m.github.prsReviewed) || 0) / n;
        t.tokens.effective += ((m.tokens && m.tokens.effective) || 0) / n;
      });
    });
    Object.keys(outMembers).forEach(function(e){
      var m = outMembers[e];
      m.observedHours = Math.round(m.observedHours * 10) / 10;
      m.meetingHours = Math.round(m.meetingHours * 10) / 10;
      m.activeDays = Math.round(m.activeDays * 10) / 10;
      m.github.commits = Math.round(m.github.commits * 10) / 10;
      m.github.prsMerged = Math.round(m.github.prsMerged * 10) / 10;
      m.github.prsReviewed = Math.round(m.github.prsReviewed * 10) / 10;
      m.tokens.effective = Math.round(m.tokens.effective);
    });
    var obs = Math.round((recent.reduce(function(a, w){ return a + ((w.totals && w.totals.observedHours) || 0); }, 0) / n) * 10) / 10;
    var comm = (first.totals && first.totals.committedHours) || 0;
    var deliv = comm > 0 ? Math.round((obs / comm) * 100) : (obs > 0 ? 100 : 0);
    return {
      weekKey: n + '-week average',
      totals: {
        committedHours: comm,
        observedHours: obs,
        meetingHours: Math.round((recent.reduce(function(a, w){ return a + ((w.totals && w.totals.meetingHours) || 0); }, 0) / n) * 10) / 10,
        staffingDeliveryPct: deliv,
        committedFte: Math.round((comm / 40) * 100) / 100,
        observedFte: Math.round((obs / 40) * 100) / 100,
        activeMembers: first.totals ? first.totals.activeMembers : 0,
        totalMembers: first.totals ? first.totals.totalMembers : 0,
        commits: Math.round((recent.reduce(function(a, w){ return a + ((w.totals && w.totals.commits) || 0); }, 0) / n) * 10) / 10,
        prsMerged: Math.round((recent.reduce(function(a, w){ return a + ((w.totals && w.totals.prsMerged) || 0); }, 0) / n) * 10) / 10,
        prsOpen: (first.totals && first.totals.prsOpen) || 0,
        prsReviewed: Math.round((recent.reduce(function(a, w){ return a + ((w.totals && w.totals.prsReviewed) || 0); }, 0) / n) * 10) / 10,
        tokens: { effective: Math.round(recent.reduce(function(a, w){ return a + ((w.totals && w.totals.tokens && w.totals.tokens.effective) || 0); }, 0) / n) }
      },
      members: outMembers
    };
  }

  function activeMetric(){
    if (!state.data) return null;
    if (state.viewMode === '4wk' && state.data.recentWeeks && state.data.recentWeeks.length > 1) {
      return avgMetricFromRecent(state.data.recentWeeks);
    }
    return state.data.metric;
  }

  function refBadges(refs){
    return (refs || []).map(function(r){ return '<span class="wt-ref">' + esc(r) + '</span>'; }).join('');
  }

  function renderHtml(){
    if (state.loading && !state.data) return '<p class="detail-muted">Loading weekly progress and meeting summary…</p>';
    if (state.error && !state.data) return '<p class="wt-status-msg is-err">' + esc(state.error) + '</p>';
    var d = state.data;
    if (!d || !d.metric) return '<p class="detail-muted">No weekly progress recorded yet.</p>';

    var m = activeMetric(), tot = m.totals || {}, sum = d.summary;
    var pct = Math.min(100, Number(tot.staffingDeliveryPct) || 0);
    var barCls = pct >= 75 ? ' is-good' : pct >= 50 ? ' is-warn' : ' is-low';
    var weeks = d.availableWeeks || [d.weekKey];
    var noEdit = d.canEdit ? '' : 'Only the project’s submitter, authors, PIs and admins can do this';
    var noSlack = noEdit || (!d.channel ? 'Set a Slack channel on this project first' : !sum ? 'Generate a summary first' : '');

    var out = '<div class="wt-progress">';
    out += '<div class="wt-toolbar">' +
      '<div class="wt-controls">' +
        '<select class="wt-select" id="wtWeekSel" aria-label="Week">' + weeks.map(function(w){
          return '<option value="' + esc(w) + '"' + (w === d.weekKey ? ' selected' : '') + '>' + esc(w + (w === d.currentWeekKey ? ' (This week)' : '')) + '</option>';
        }).join('') + '</select>' +
        '<button type="button" class="wt-pill' + (state.viewMode === 'week' ? ' is-active' : '') + '" data-wt-view="week">This week</button>' +
        '<button type="button" class="wt-pill' + (state.viewMode === '4wk' ? ' is-active' : '') + '" data-wt-view="4wk">4-week avg</button>' +
      '</div>' +
      '<div class="wt-controls">' +
        '<button type="button" class="btn-box is-primary" id="wtPresent">Present in meeting</button>' +
        '<button type="button" class="btn-box" id="wtRefresh"' + (noEdit || state.busy ? ' disabled title="' + esc(noEdit || 'Refreshing…') + '"' : '') + '>' + (state.busy ? 'Refreshing…' : 'Refresh summary') + '</button>' +
        '<button type="button" class="btn-box" id="wtShareSlack"' + (noSlack || state.busy ? ' disabled title="' + esc(noSlack || 'Working…') + '"' : '') + '>Post to Slack</button>' +
      '</div>' +
    '</div>';

    if (state.status) out += '<p class="wt-status-msg">' + esc(state.status) + '</p>';
    if (state.error) out += '<p class="wt-status-msg is-err">' + esc(state.error) + '</p>';

    out += '<section class="wt-section">' +
      '<div class="wt-head"><div><h3>Staffing Reality vs. Commitment</h3>' +
      '<p class="wt-sub">Automatic from GitHub, coding-agent tokens, board cards, and weekly project meetings (zero self-reporting).</p></div>' +
      '<div style="font-family:var(--sans);font-variant-numeric:tabular-nums"><strong>' + (tot.observedFte || 0).toFixed(2) + ' FTE</strong> <span style="color:var(--muted)">/ ' + (tot.committedFte || 0).toFixed(2) + ' committed (' + (tot.staffingDeliveryPct || 0) + '%)</span></div></div>' +
      '<div class="wt-bar-track"><div class="wt-bar-fill' + barCls + '" style="width:' + pct + '%"></div></div>' +
      '<div class="wt-kpis">' +
        '<div class="wt-kpi"><div class="wt-kpi-label">Observed / Committed</div><div class="wt-kpi-val">' + esc(WM.formatHours(tot.observedHours)) + ' / ' + esc(WM.formatHours(tot.committedHours)) + '</div><div class="wt-kpi-note">incl. ' + esc(WM.formatHours(tot.meetingHours || 0)) + ' meetings</div></div>' +
        '<div class="wt-kpi"><div class="wt-kpi-label">PRs Merged / Open</div><div class="wt-kpi-val">' + (tot.prsMerged || 0) + ' / ' + (tot.prsOpen || 0) + '</div><div class="wt-kpi-note">' + (tot.prsReviewed || 0) + ' PR reviews</div></div>' +
        '<div class="wt-kpi"><div class="wt-kpi-label">Commits</div><div class="wt-kpi-val">' + (tot.commits || 0) + '</div><div class="wt-kpi-note">' + (tot.activeMembers || 0) + ' of ' + (tot.totalMembers || 0) + ' active</div></div>' +
        '<div class="wt-kpi"><div class="wt-kpi-label">Effective Tokens</div><div class="wt-kpi-val">' + esc(WM.formatTokens((tot.tokens && tot.tokens.effective) || 0)) + '</div><div class="wt-kpi-note">local + lab proxy</div></div>' +
      '</div></section>';

    out += '<section class="wt-section">' +
      '<div class="wt-head"><h3>Weekly Contribution by Member</h3>' +
      '<div class="wt-controls">' +
        '<button type="button" class="wt-pill' + (state.metricMode === 'hours' ? ' is-active' : '') + '" data-wt-metric="hours">Hours vs. Committed</button>' +
        '<button type="button" class="wt-pill' + (state.metricMode === 'tokens' ? ' is-active' : '') + '" data-wt-metric="tokens">Effective Tokens</button>' +
        '<button type="button" class="wt-pill' + (state.metricMode === 'github' ? ' is-active' : '') + '" data-wt-metric="github">GitHub Output</button>' +
      '</div></div>' +
      Charts.projectMemberHistogramHtml(m, state.metricMode) +
    '</section>';

    if (sum && sum.teamOverall) {
      var writerNote = sum.writer === 'rules' ? 'Rule-based summary' : 'Written by ' + (sum.writer === 'sofya' ? 'Jude' : 'Claude');
      out += '<div class="wt-summary-grid">' +
        '<section class="wt-section" style="margin-bottom:0">' +
          '<div class="wt-head"><h3>Team Overall Summary</h3><span class="wt-sub">' + esc(writerNote + ' · ' + d.weekKey) + '</span></div>' +
          '<p class="wt-headline">' + esc(sum.teamOverall.headline || '') + '</p>' +
          '<ul class="wt-list">' + (sum.teamOverall.highlights || []).map(function(h){
            return '<li>' + esc(h.text) + refBadges(h.refs) + '</li>';
          }).join('') + '</ul>' +
        '</section>' +
        '<section class="wt-section" style="margin-bottom:0">' +
          '<div class="wt-head"><h3>Needs Attention</h3></div>' +
          ((sum.teamOverall.attention || []).length
            ? '<ul class="wt-attn">' + sum.teamOverall.attention.map(function(a){
                return '<li class="' + (a.kind === 'inactive_member' ? 'is-muted' : '') + '">' + esc(a.text) + (a.ref ? refBadges([a.ref]) : '') + '</li>';
              }).join('') + '</ul>'
            : '<p class="wt-sub">No stale PRs or staffing flags this week.</p>') +
        '</section>' +
      '</div>';

      out += '<section style="margin-bottom:18px"><h3 style="margin:0 0 12px;font-family:var(--serif);font-size:20px;color:var(--ink)">What Each Member Did</h3>' +
        '<div class="wt-member-grid">' + (sum.members || []).map(function(sm){
          var mm = (m.members && m.members[sm.email]) || {};
          var g = mm.github || {};
          return '<article class="wt-member-card">' +
            '<div class="wt-member-top"><div><span class="wt-member-name">' + esc(sm.name || sm.email) + '</span>' +
              (sm.roles && sm.roles.length ? '<span class="wt-member-role">' + esc(sm.roles.join(', ')) + '</span>' : '') + '</div>' +
              '<span class="wt-member-hrs">' + esc(WM.formatHours(mm.observedHours || 0)) + ' / ' + esc(WM.formatHours(mm.committedHours || 0)) + '</span></div>' +
            '<div class="wt-member-strip">' +
              '<span>' + (g.prsMerged || 0) + ' PRs</span>' +
              '<span>' + (g.commits || 0) + ' commits</span>' +
              '<span>' + (g.prsReviewed || 0) + ' reviews</span>' +
              '<span>' + esc(WM.formatTokens((mm.tokens && mm.tokens.effective) || 0)) + ' tok</span>' +
              '<span>' + (mm.activeDays || 0) + 'd active</span>' +
            '</div>' +
            '<p class="wt-member-sum">' + esc(sm.summary || '') + '</p>' +
            ((sm.accomplishments || []).length ? '<ul class="wt-list">' + sm.accomplishments.map(function(a){
              return '<li>' + esc(a.text) + refBadges(a.refs) + '</li>';
            }).join('') + '</ul>' : '') +
          '</article>';
        }).join('') + '</div></section>';
    }

    out += '</div>';
    return out;
  }

  function buildSlides(){
    var d = state.data, m = activeMetric(), tot = (m && m.totals) || {}, sum = d && d.summary;
    var slides = [];
    slides.push({
      label: state.title + ' · Team Overall (' + (d ? d.weekKey : '') + ')',
      html: '<p class="wt-sub" style="text-transform:uppercase;letter-spacing:.08em">' + esc(d.weekKey) + '</p>' +
        '<h2>' + esc(state.title) + '</h2>' +
        '<p class="wt-headline" style="font-size:22px">' + esc((sum && sum.teamOverall && sum.teamOverall.headline) || '') + '</p>' +
        '<div class="wt-section"><div class="wt-kpis">' +
          '<div class="wt-kpi"><div class="wt-kpi-label">Staffing Delivered</div><div class="wt-kpi-val">' + (tot.staffingDeliveryPct || 0) + '%</div><div class="wt-kpi-note">' + (tot.observedFte || 0).toFixed(2) + ' / ' + (tot.committedFte || 0).toFixed(2) + ' FTE</div></div>' +
          '<div class="wt-kpi"><div class="wt-kpi-label">PRs Merged / Open</div><div class="wt-kpi-val">' + (tot.prsMerged || 0) + ' / ' + (tot.prsOpen || 0) + '</div><div class="wt-kpi-note">' + (tot.prsReviewed || 0) + ' reviews</div></div>' +
          '<div class="wt-kpi"><div class="wt-kpi-label">Commits</div><div class="wt-kpi-val">' + (tot.commits || 0) + '</div><div class="wt-kpi-note">' + (tot.activeMembers || 0) + ' of ' + (tot.totalMembers || 0) + ' active</div></div>' +
          '<div class="wt-kpi"><div class="wt-kpi-label">Effective Tokens</div><div class="wt-kpi-val">' + esc(WM.formatTokens((tot.tokens && tot.tokens.effective) || 0)) + '</div><div class="wt-kpi-note">incl. ' + esc(WM.formatHours(tot.meetingHours || 0)) + ' meetings</div></div>' +
        '</div></div>' +
        (sum && sum.teamOverall && sum.teamOverall.highlights && sum.teamOverall.highlights.length
          ? '<div class="wt-section"><h3>Key Highlights</h3><ul class="wt-list">' + sum.teamOverall.highlights.map(function(h){ return '<li>' + esc(h.text) + refBadges(h.refs) + '</li>'; }).join('') + '</ul></div>'
          : '')
    });
    slides.push({
      label: state.title + ' · Weekly Contribution Histograms',
      html: '<h2>Weekly Contribution by Member</h2>' +
        '<div class="wt-section"><h3>Hours Worked vs. Committed</h3>' + Charts.projectMemberHistogramHtml(m, 'hours') + '</div>' +
        '<div class="wt-section"><h3>Effective Tokens Used</h3>' + Charts.projectMemberHistogramHtml(m, 'tokens') + '</div>'
    });
    if (sum && sum.members && sum.members.length) {
      slides.push({
        label: state.title + ' · Member by Member',
        html: '<h2>What Each Member Accomplished</h2>' +
          '<div class="wt-member-grid">' + sum.members.map(function(sm){
            var mm = (m.members && m.members[sm.email]) || {};
            return '<div class="wt-member-card">' +
              '<div class="wt-member-top"><span class="wt-member-name">' + esc(sm.name) + '</span><span class="wt-member-hrs">' + esc(WM.formatHours(mm.observedHours || 0)) + ' / ' + esc(WM.formatHours(mm.committedHours || 0)) + ' · ' + esc(WM.formatTokens((mm.tokens && mm.tokens.effective) || 0)) + '</span></div>' +
              '<p class="wt-member-sum" style="margin-top:8px">' + esc(sm.summary || '') + '</p>' +
              ((sm.accomplishments || []).length ? '<ul class="wt-list">' + sm.accomplishments.map(function(a){ return '<li>' + esc(a.text) + refBadges(a.refs) + '</li>'; }).join('') + '</ul>' : '') +
            '</div>';
          }).join('') + '</div>'
      });
    }
    slides.push({
      label: state.title + ' · Attention & Discussion',
      html: '<h2>Needs Attention in Today’s Meeting</h2>' +
        '<div class="wt-section">' + ((sum && sum.teamOverall && sum.teamOverall.attention && sum.teamOverall.attention.length)
          ? '<ul class="wt-attn">' + sum.teamOverall.attention.map(function(a){ return '<li>' + esc(a.text) + (a.ref ? refBadges([a.ref]) : '') + '</li>'; }).join('') + '</ul>'
          : '<p class="wt-sub">No open blockers or staffing flags raised this week.</p>') + '</div>'
    });
    return slides;
  }

  function renderPresent(){
    if (!state.presentOpen) {
      if (presentEl) { presentEl.remove(); presentEl = null; }
      if (keyHandler) { window.removeEventListener('keydown', keyHandler); keyHandler = null; }
      return;
    }
    var slides = buildSlides();
    state.presentSlide = Math.max(0, Math.min(slides.length - 1, state.presentSlide));
    var s = slides[state.presentSlide];
    if (!presentEl) {
      presentEl = document.createElement('div');
      presentEl.className = 'wt-present';
      document.body.appendChild(presentEl);
    }
    presentEl.innerHTML = '<div class="wt-present-bar">' +
      '<span><strong>BOLD.OS</strong> · ' + esc(s.label) + '</span>' +
      '<div class="wt-controls">' +
        '<span class="wt-sub" style="margin:0 8px 0 0">Slide ' + (state.presentSlide + 1) + ' / ' + slides.length + '</span>' +
        '<button type="button" class="btn-box" id="wtPrev"' + (state.presentSlide === 0 ? ' disabled' : '') + '>← Prev</button>' +
        '<button type="button" class="btn-box" id="wtNext"' + (state.presentSlide >= slides.length - 1 ? ' disabled' : '') + '>Next →</button>' +
        '<button type="button" class="btn-box is-primary" id="wtClose">Exit (Esc)</button>' +
      '</div></div><div class="wt-present-body">' + s.html + '</div>';

    presentEl.querySelector('#wtPrev').onclick = function(){ state.presentSlide--; renderPresent(); };
    presentEl.querySelector('#wtNext').onclick = function(){ state.presentSlide++; renderPresent(); };
    presentEl.querySelector('#wtClose').onclick = function(){ state.presentOpen = false; renderPresent(); };
    if (!keyHandler) {
      keyHandler = function(e){
        if (e.key === 'Escape') { state.presentOpen = false; renderPresent(); }
        else if (e.key === 'ArrowRight') { state.presentSlide++; renderPresent(); }
        else if (e.key === 'ArrowLeft') { state.presentSlide--; renderPresent(); }
      };
      window.addEventListener('keydown', keyHandler);
    }
  }

  function draw(){
    if (!mountEl) return;
    mountEl.innerHTML = renderHtml();
    var sel = mountEl.querySelector('#wtWeekSel');
    if (sel) sel.addEventListener('change', function(){ load(state.pid, state.title, sel.value); });
    mountEl.querySelectorAll('[data-wt-view]').forEach(function(b){
      b.addEventListener('click', function(){ state.viewMode = b.getAttribute('data-wt-view'); draw(); });
    });
    mountEl.querySelectorAll('[data-wt-metric]').forEach(function(b){
      b.addEventListener('click', function(){ state.metricMode = b.getAttribute('data-wt-metric'); draw(); });
    });
    var presentBtn = mountEl.querySelector('#wtPresent');
    if (presentBtn) presentBtn.addEventListener('click', function(){ state.presentOpen = true; state.presentSlide = 0; renderPresent(); });

    var refreshBtn = mountEl.querySelector('#wtRefresh');
    if (refreshBtn && !refreshBtn.disabled) refreshBtn.addEventListener('click', function(){
      state.busy = true; state.error = ''; state.status = 'Syncing GitHub & regenerating summary…'; draw();
      callProgress({ action: 'refresh', pid: state.pid, weekKey: state.weekKey }).then(function(res){
        state.busy = false;
        state.data = Object.assign({}, state.data, { metric: res.metric, summary: res.summary });
        state.status = 'Summary updated.';
        draw();
      }).catch(function(err){
        state.busy = false; state.status = ''; state.error = (err && err.message) || 'Refresh failed.'; draw();
      });
    });

    var shareBtn = mountEl.querySelector('#wtShareSlack');
    if (shareBtn && !shareBtn.disabled) shareBtn.addEventListener('click', async function(){
      var ch = (state.data && state.data.channel) || 'its Slack channel';
      var ok = await BOLD.confirmAction({
        title: 'Post weekly summary to ' + ch + '?',
        go: 'Post summary',
        always: true,
        effects: ['Post the ' + state.data.weekKey + ' summary for ' + state.title + ' in ' + ch + ' (or to pilot testers while in pilot)']
      });
      if (!ok) return;
      state.busy = true; state.error = ''; state.status = 'Posting to Slack…'; draw();
      callProgress({ action: 'shareSlack', pid: state.pid, weekKey: state.weekKey }).then(function(res){
        state.busy = false; state.status = 'Posted to ' + ((res && res.channel) || ch) + '.'; draw();
      }).catch(function(err){
        state.busy = false; state.status = ''; state.error = (err && err.message) || 'Could not post to Slack.'; draw();
      });
    });
  }

  function load(pid, title, weekKey){
    state.pid = pid;
    state.title = title || 'Project';
    state.weekKey = weekKey || '';
    state.loading = true;
    state.error = '';
    state.status = '';
    draw();
    callProgress({ action: 'get', pid: pid, weekKey: weekKey || undefined }).then(function(res){
      state.loading = false;
      state.data = res;
      state.weekKey = res.weekKey;
      draw();
    }).catch(function(err){
      state.loading = false;
      state.error = (err && err.message) || 'Could not load project progress.';
      draw();
    });
  }

  function mount(el, opts){
    mountEl = el;
    if (!el || !opts || !opts.pid) return;
    if (state.pid === opts.pid && state.data) { draw(); return; }
    load(opts.pid, opts.title, '');
  }

  function stop(){
    mountEl = null;
    if (state.presentOpen) { state.presentOpen = false; renderPresent(); }
  }

  window.ProjectProgress = { mount: mount, stop: stop };
})();
