// Lab-wide Workload tab on people.html (#workload):
// shows cross-project % of full-time expectations histograms and project staffing reality
// for PIs, admins, and supervisors (memberWorkload callable, action: 'lab').
(function(){
  'use strict';
  var esc = BOLD.escapeHtml;
  var WM = window.BoldWorkMetrics;
  var Charts = window.BoldWorkCharts;

  var state = {
    weekKey: '',
    use4wk: false,
    filter: 'all',
    selectedEmail: '',
    data: null,
    loading: false,
    error: '',
    presentOpen: false,
    presentSlide: 0
  };
  var rootEl = null;
  var presentEl = null;
  var keyHandler = null;

  function callWorkload(payload){
    return firebase.app().functions('europe-west2').httpsCallable('memberWorkload')(payload).then(function(r){ return r.data; });
  }

  function filteredMembers(){
    var list = (state.data && state.data.members) || [];
    if (state.filter === 'all') return list;
    return list.filter(function(m){ return m.workloadFlag === state.filter; });
  }

  function countBy(flag){
    var list = (state.data && state.data.members) || [];
    if (flag === 'all') return list.length;
    return list.filter(function(m){ return m.workloadFlag === flag; }).length;
  }

  function memberDetailHtml(m){
    if (!m) return '';
    var pct = state.use4wk ? m.rolling4wkFullTimePct : m.fullTimePct;
    var hrs = state.use4wk ? m.rolling4wkHours : m.totalObservedHours;
    var mt = m.meetingsBucket || {};
    var ext = m.externalBucket || {};
    var cards = (m.projects || []).map(function(p){
      return '<div class="wt-drill-item"><strong>' + esc(p.title) + '</strong>' +
        '<div>' + esc(WM.formatHours(p.observedHours)) + ' <span style="color:var(--muted)">/ ' + esc(WM.formatHours(p.committedHours)) + ' committed</span></div>' +
        '<div style="color:var(--muted)">' + (p.prsMerged || 0) + ' PRs · ' + (p.commits || 0) + ' commits · ' + esc(WM.formatTokens(p.tokensEffective || 0)) + ' tok</div></div>';
    });
    if (mt.totalHours > 0) {
      cards.push('<div class="wt-drill-item"><strong>Meetings attended</strong>' +
        '<div>' + esc(WM.formatHours(mt.totalHours)) + ' <span style="color:var(--muted)">(' + (mt.count || 0) + ' recurring)</span></div>' +
        '<div style="color:var(--muted)">Proj ' + esc(WM.formatHours(mt.projectHours || 0)) + ' · Sup ' + esc(WM.formatHours(mt.supervisionHours || 0)) + ' · Lab ' + esc(WM.formatHours(mt.labSeriesHours || 0)) + '</div></div>');
    }
    if (ext.observedHours > 0 || ext.tokensEffective > 0) {
      cards.push('<div class="wt-drill-item"><strong>Other / external repos</strong>' +
        '<div>' + esc(WM.formatHours(ext.observedHours || 0)) + '</div>' +
        '<div style="color:var(--muted)">' + esc(WM.formatTokens(ext.tokensEffective || 0)) + ' eff. tok · ' + (ext.reposCount || 0) + ' repo(s)</div></div>');
    }

    return '<div class="wt-drill">' +
      '<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px">' +
        '<div><strong>' + esc(m.name || m.email) + '</strong> <span style="color:var(--muted)">' + esc(m.role || '') + ' · ' + esc(WM.formatHours(m.capacityHours || 40)) + ' target</span> ' + Charts.flagBadgeHtml(m.workloadFlag) + '</div>' +
        '<strong>' + (pct || 0) + '% of full-time (' + esc(WM.formatHours(hrs)) + ' / ' + esc(WM.formatHours(m.capacityHours || 40)) + ')</strong>' +
      '</div>' +
      '<div style="margin-top:6px;font-size:12px;color:var(--muted)">' + (m.flagReasons || []).map(function(r){ return '• ' + esc(r); }).join(' &nbsp; ') + '</div>' +
      (cards.length ? '<div class="wt-drill-grid">' + cards.join('') + '</div>' : '') +
    '</div>';
  }

  function renderHtml(){
    if (state.loading && !state.data) return '<p class="proj-msg">Loading cross-project workload…</p>';
    if (state.error) return '<p class="proj-msg">' + esc(state.error) + '</p>';
    var d = state.data;
    if (!d) return '<p class="proj-msg">No workload snapshots recorded yet.</p>';

    var list = filteredMembers();
    var selected = list.filter(function(m){ return m.email === state.selectedEmail; })[0] || list[0] || null;
    if (selected) state.selectedEmail = selected.email;

    var weeks = d.availableWeeks || [d.weekKey];
    var scopeNote = d.scope === 'supervisees' ? 'Showing people you supervise.' : 'Showing everyone in BOLD (PI / admin view).';

    var out = '<div class="wt-lab">';
    out += '<div class="wt-toolbar">' +
      '<div class="wt-controls">' +
        '<select class="wt-select" id="wlWeekSel" aria-label="Week">' + weeks.map(function(w){
          return '<option value="' + esc(w) + '"' + (w === d.weekKey ? ' selected' : '') + '>' + esc(w + (w === d.currentWeekKey ? ' (This week)' : '')) + '</option>';
        }).join('') + '</select>' +
        '<button type="button" class="wt-pill' + (!state.use4wk ? ' is-active' : '') + '" data-wl-win="week">This week</button>' +
        '<button type="button" class="wt-pill' + (state.use4wk ? ' is-active' : '') + '" data-wl-win="4wk">4-week avg</button>' +
      '</div>' +
      '<div class="wt-controls">' +
        '<span class="wt-sub" style="margin:0 8px 0 0">' + esc(scopeNote) + '</span>' +
        '<button type="button" class="btn-box is-primary" id="wlPresent">Present staffing overview</button>' +
      '</div>' +
    '</div>';

    // Filter pills
    out += '<div class="wt-controls" style="margin-bottom:16px">' + [
      ['all', 'All (' + countBy('all') + ')'],
      ['overworking', 'Overworking (' + countBy('overworking') + ')'],
      ['on_track', 'On track (' + countBy('on_track') + ')'],
      ['underworking', 'Underworking (' + countBy('underworking') + ')'],
      ['incomplete_telemetry', 'Telemetry incomplete (' + countBy('incomplete_telemetry') + ')']
    ].map(function(f){
      return '<button type="button" class="wt-pill' + (state.filter === f[0] ? ' is-active' : '') + '" data-wl-filter="' + f[0] + '">' + esc(f[1]) + '</button>';
    }).join('') + '</div>';

    // Histogram A: Distribution
    out += '<section class="wt-section">' +
      '<div class="wt-head"><div><h3>Lab Distribution: Effective % of Full-Time Expectations</h3>' +
      '<p class="wt-sub">How many members fall into each utilization band across all projects + recurring meetings.</p></div>' +
      '<span class="wt-sub">' + esc(state.use4wk ? '4-week rolling avg' : d.weekKey) + '</span></div>' +
      Charts.distributionHistogramHtml(d.members || [], state.use4wk) +
    '</section>';

    // Histogram B: Individual % FTE stacked by project + Meetings + External
    out += '<section class="wt-section">' +
      '<div class="wt-head"><div><h3>Individual Utilization Across All Projects (% of Full-Time)</h3>' +
      '<p class="wt-sub">Each person’s observed hours (GitHub + tokens + meetings) as a percentage of their full-time expectation.</p></div></div>' +
      Charts.stackedFteHistogramHtml(list, state.use4wk, state.selectedEmail) +
      memberDetailHtml(selected) +
    '</section>';

    // Histogram C: Project Staffing Reality
    out += '<section class="wt-section">' +
      '<div class="wt-head"><div><h3>Project Staffing Reality (Committed vs. Observed FTE)</h3>' +
      '<p class="wt-sub">Shows which projects are genuinely understaffed relative to declared commitments (1.00 FTE = 40 h/wk).</p></div></div>' +
      Charts.projectStaffingChartHtml(d.projectStaffing || []) +
    '</section>';

    // Detailed Table
    out += '<section class="wt-section">' +
      '<div class="wt-head"><h3>Member Breakdown</h3></div>' +
      '<div class="wt-table-wrap"><table class="wt-table"><thead><tr>' +
        '<th>Member</th><th>Projects</th><th>Committed</th><th>Observed</th><th>% Full-Time</th><th>Meetings</th><th>Eff. Tokens</th><th>GitHub</th><th>Status</th>' +
      '</tr></thead><tbody>' + list.map(function(m){
        var hrs = state.use4wk ? m.rolling4wkHours : m.totalObservedHours;
        var pct = state.use4wk ? m.rolling4wkFullTimePct : m.fullTimePct;
        var g = m.github || {};
        return '<tr data-email="' + esc(m.email) + '"' + (m.email === state.selectedEmail ? ' class="is-selected"' : '') + '>' +
          '<td><strong>' + esc(m.name || m.email) + '</strong><div style="font-size:11px;color:var(--muted)">' + esc(m.role || '') + '</div></td>' +
          '<td>' + ((m.projects && m.projects.length) || 0) + '</td>' +
          '<td>' + esc(WM.formatHours(m.totalCommittedHours)) + '</td>' +
          '<td>' + esc(WM.formatHours(hrs)) + '</td>' +
          '<td><strong>' + (pct || 0) + '%</strong></td>' +
          '<td>' + esc(WM.formatHours((m.meetingsBucket && m.meetingsBucket.totalHours) || 0)) + '</td>' +
          '<td>' + esc(WM.formatTokens((m.tokens && m.tokens.effective) || 0)) + '</td>' +
          '<td>' + (g.prsMerged || 0) + ' PR · ' + (g.commits || 0) + 'c · ' + (g.prsReviewed || 0) + 'r</td>' +
          '<td>' + Charts.flagBadgeHtml(m.workloadFlag) + '</td>' +
        '</tr>';
      }).join('') + '</tbody></table></div>' +
    '</section>';

    out += '</div>';
    return out;
  }

  function renderPresent(){
    if (!state.presentOpen) {
      if (presentEl) { presentEl.remove(); presentEl = null; }
      if (keyHandler) { window.removeEventListener('keydown', keyHandler); keyHandler = null; }
      return;
    }
    var d = state.data || {};
    var slides = [
      {
        label: 'Project Staffing Reality (' + d.weekKey + ')',
        html: '<h2>Which Projects Are Actually Understaffed?</h2>' +
          '<p class="wt-sub" style="margin-bottom:16px">Committed FTE vs. Observed FTE across active projects (1.00 FTE = 40 h/wk · ' + esc(d.weekKey) + ').</p>' +
          '<div class="wt-section">' + Charts.projectStaffingChartHtml(d.projectStaffing || []) + '</div>'
      },
      {
        label: 'Individual % of Full-Time Expectations (' + d.weekKey + ')',
        html: '<h2>Effective % of Full-Time Expectations Across All Projects</h2>' +
          '<p class="wt-sub" style="margin-bottom:16px">Stacked by project + meetings + external repos against the 100% full-time expectation line.</p>' +
          '<div class="wt-section">' + Charts.stackedFteHistogramHtml(d.members || [], state.use4wk, '') + '</div>'
      },
      {
        label: 'Lab Utilization Distribution (' + d.weekKey + ')',
        html: '<h2>Lab Utilization Distribution</h2>' +
          '<div class="wt-section">' + Charts.distributionHistogramHtml(d.members || [], state.use4wk) + '</div>'
      }
    ];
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
        '<button type="button" class="btn-box" id="wlPrev"' + (state.presentSlide === 0 ? ' disabled' : '') + '>← Prev</button>' +
        '<button type="button" class="btn-box" id="wlNext"' + (state.presentSlide >= slides.length - 1 ? ' disabled' : '') + '>Next →</button>' +
        '<button type="button" class="btn-box is-primary" id="wlClose">Exit (Esc)</button>' +
      '</div></div><div class="wt-present-body">' + s.html + '</div>';

    presentEl.querySelector('#wlPrev').onclick = function(){ state.presentSlide--; renderPresent(); };
    presentEl.querySelector('#wlNext').onclick = function(){ state.presentSlide++; renderPresent(); };
    presentEl.querySelector('#wlClose').onclick = function(){ state.presentOpen = false; renderPresent(); };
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
    if (!rootEl) return;
    rootEl.innerHTML = renderHtml();
    var sel = rootEl.querySelector('#wlWeekSel');
    if (sel) sel.addEventListener('change', function(){ load(sel.value); });
    rootEl.querySelectorAll('[data-wl-win]').forEach(function(b){
      b.addEventListener('click', function(){ state.use4wk = b.getAttribute('data-wl-win') === '4wk'; draw(); });
    });
    rootEl.querySelectorAll('[data-wl-filter]').forEach(function(b){
      b.addEventListener('click', function(){ state.filter = b.getAttribute('data-wl-filter'); draw(); });
    });
    rootEl.querySelectorAll('.wt-fte-row, .wt-table tbody tr[data-email]').forEach(function(el){
      el.addEventListener('click', function(){ state.selectedEmail = el.getAttribute('data-email'); draw(); });
    });
    var pBtn = rootEl.querySelector('#wlPresent');
    if (pBtn) pBtn.addEventListener('click', function(){ state.presentOpen = true; state.presentSlide = 0; renderPresent(); });
  }

  function load(weekKey){
    state.loading = true;
    state.error = '';
    draw();
    callWorkload({ action: 'lab', weekKey: weekKey || undefined }).then(function(res){
      state.loading = false;
      state.data = res;
      state.weekKey = res.weekKey;
      draw();
    }).catch(function(err){
      state.loading = false;
      state.error = (err && err.message) || 'Could not load lab workload.';
      draw();
    });
  }

  function mount(el){
    rootEl = el;
    if (!el) return;
    if (state.data) { draw(); return; }
    load('');
  }

  window.PeopleWorkload = { mount: mount };
})();
