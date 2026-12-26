// Personal Workload tab on profile.html (#workload) and supervisor/PI card on person.html (#workload):
// shows your % of full-time expectations across projects + meetings + external repos,
// 4-week trend, and one-time setup/revocation of personal coding-agent reporter tokens.
(function(){
  'use strict';
  var esc = BOLD.escapeHtml;
  var WM = window.BoldWorkMetrics;
  var Charts = window.BoldWorkCharts;

  var HEARTBEAT_URL = 'https://europe-west2-bold-d7ff2.cloudfunctions.net/workTelemetryHeartbeat';

  function callWorkload(payload){
    return firebase.app().functions('europe-west2').httpsCallable('memberWorkload')(payload).then(function(r){ return r.data; });
  }
  function callToken(payload){
    return firebase.app().functions('europe-west2').httpsCallable('workTelemetryToken')(payload).then(function(r){ return r.data; });
  }

  function formatAgo(ms){
    if (!ms) return 'Never';
    var mins = Math.max(0, Math.round((Date.now() - ms) / 60000));
    if (mins < 2) return 'Just now';
    if (mins < 60) return mins + ' min ago';
    var hrs = Math.round(mins / 60);
    if (hrs < 48) return hrs + ' h ago';
    return Math.round(hrs / 24) + ' d ago';
  }

  function summaryHtml(data, isSelf){
    var cur = data && data.current;
    var trend = (data && data.trend) || [];
    var out = '';

    if (cur) {
      var mt = cur.meetingsBucket || {};
      var ext = cur.externalBucket || {};
      var g = cur.github || {};
      out += '<section class="wt-section">' +
        '<div class="wt-head"><div><h3>' + (isSelf ? 'Your Weekly Workload' : 'Weekly Workload') + ' (' + esc(cur.weekKey) + ')</h3>' +
        '<p class="wt-sub">Visible only to ' + (isSelf ? 'you, PIs/admins, and your supervisors' : 'this person, PIs/admins, and their supervisors') + '.</p></div>' +
        Charts.flagBadgeHtml(cur.workloadFlag) + '</div>' +
        '<div class="wt-kpis" style="margin-bottom:16px">' +
          '<div class="wt-kpi"><div class="wt-kpi-label">Effective % Full-Time</div><div class="wt-kpi-val">' + (cur.fullTimePct || 0) + '%</div><div class="wt-kpi-note">' + esc(WM.formatHours(cur.totalObservedHours)) + ' / ' + esc(WM.formatHours(cur.capacityHours)) + ' target</div></div>' +
          '<div class="wt-kpi"><div class="wt-kpi-label">4-Week Avg</div><div class="wt-kpi-val">' + (cur.rolling4wkFullTimePct || 0) + '%</div><div class="wt-kpi-note">' + esc(WM.formatHours(cur.rolling4wkHours)) + '/wk avg</div></div>' +
          '<div class="wt-kpi"><div class="wt-kpi-label">Declared Commitments</div><div class="wt-kpi-val">' + esc(WM.formatHours(cur.totalCommittedHours)) + '</div><div class="wt-kpi-note">' + ((cur.projects && cur.projects.length) || 0) + ' active projects</div></div>' +
          '<div class="wt-kpi"><div class="wt-kpi-label">Meetings Attended</div><div class="wt-kpi-val">' + esc(WM.formatHours(mt.totalHours || 0)) + '</div><div class="wt-kpi-note">' + (mt.count || 0) + ' recurring meetings</div></div>' +
          '<div class="wt-kpi"><div class="wt-kpi-label">Effective Tokens</div><div class="wt-kpi-val">' + esc(WM.formatTokens((cur.tokens && cur.tokens.effective) || 0)) + '</div><div class="wt-kpi-note">' + (g.prsMerged || 0) + ' PRs · ' + (g.commits || 0) + ' commits</div></div>' +
        '</div>' +
        '<h4 style="margin:0 0 8px;font-family:var(--sans);font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)">4-Week Trend (% of Full-Time Expectation)</h4>' +
        Charts.trendBarsHtml(trend) +
        '<div class="wt-drill-grid" style="margin-top:14px">' +
          (cur.projects || []).map(function(p){
            return '<div class="wt-drill-item"><strong>' + esc(p.title) + '</strong><div>' + esc(WM.formatHours(p.observedHours)) + ' / ' + esc(WM.formatHours(p.committedHours)) + ' committed</div></div>';
          }).join('') +
          (ext.observedHours > 0 ? '<div class="wt-drill-item"><strong>Other / external repos</strong><div>' + esc(WM.formatHours(ext.observedHours)) + ' · ' + esc(WM.formatTokens(ext.tokensEffective || 0)) + ' tok</div></div>' : '') +
        '</div>' +
      '</section>';
    } else {
      out += '<section class="wt-section"><p class="wt-sub">No weekly workload snapshot recorded yet for ' + esc((data && data.weekKey) || 'this week') + '. Snapshots update hourly once GitHub or token telemetry is connected.</p></section>';
    }
    return out;
  }

  function mountSelf(el){
    if (!el) return;
    var state = { data: null, loading: true, error: '', newToken: '', msg: '', busy: false };

    function draw(){
      if (state.loading && !state.data) { el.innerHTML = '<p class="proj-msg">Loading your workload…</p>'; return; }
      if (state.error && !state.data) { el.innerHTML = '<p class="wt-status-msg is-err">' + esc(state.error) + '</p>'; return; }
      var d = state.data || {};
      var tokens = d.tokens || [];
      var activeTokens = tokens.filter(function(t){ return !t.revoked; });
      var latestHb = activeTokens.reduce(function(m, t){ return Math.max(m, t.lastUsedAt || 0); }, 0);
      var toolsSeen = Array.from(new Set(activeTokens.reduce(function(a, t){ return a.concat(t.toolsSeen || []); }, [])));

      var out = summaryHtml(d, true);

      // Telemetry connection & token manager
      out += '<section class="wt-section">' +
        '<div class="wt-head"><div><h3>Automatic Work Telemetry</h3>' +
        '<p class="wt-sub">Connect your local coding agents (Claude Code, Codex, Cursor, Antigravity) once. Only token counts and turn timestamps are uploaded — never prompts or code; external repo names are hashed locally.</p></div></div>' +
        '<div class="wt-tel-grid">' +
          '<div class="wt-tel-item' + (d.githubLogin ? ' is-ok' : '') + '"><strong>' + (d.githubLogin ? '✓ GitHub Linked' : 'GitHub not linked') + '</strong><div class="wt-sub">' + (d.githubLogin ? '@' + esc(d.githubLogin) : '<a href="#linked-accounts">Link GitHub</a>') + '</div></div>' +
          '<div class="wt-tel-item' + (latestHb ? ' is-ok' : '') + '"><strong>' + (latestHb ? '✓ Local Agent Reporter' : 'Local Reporter not synced') + '</strong><div class="wt-sub">' + (latestHb ? 'Last sync: ' + esc(formatAgo(latestHb)) + (toolsSeen.length ? ' · ' + esc(toolsSeen.join(', ')) : '') : 'Create a token below to connect') + '</div></div>' +
          '<div class="wt-tel-item is-ok"><strong>✓ Recurring Meetings</strong><div class="wt-sub">Project, supervision &amp; lab meetings credited automatically</div></div>' +
        '</div>';

      if (state.newToken) {
        var cmd = 'node scripts/bold-work-reporter.mjs --endpoint "' + HEARTBEAT_URL + '" --token "' + state.newToken + '"';
        out += '<div class="wt-drill" style="margin-bottom:14px">' +
          '<strong>Copy this token now — it won’t be shown again.</strong>' +
          '<p class="wt-sub" style="margin:4px 0 8px">Run once to sync the last 7 days (or schedule every 30 min via cron / LaunchAgent / Claude Code Stop hook):</p>' +
          (BOLD.copyBoxHtml ? BOLD.copyBoxHtml(cmd) : '<pre><code>' + esc(cmd) + '</code></pre>') +
        '</div>';
      }

      out += '<form id="wtTokenForm" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px">' +
        '<input type="text" id="wtTokenLabel" placeholder="Device label (e.g. MacBook Pro)" maxlength="80" class="wt-select" style="min-width:220px" required>' +
        '<button type="submit" class="btn-box is-primary"' + (state.busy ? ' disabled' : '') + '>Create reporter token</button>' +
      '</form>';

      if (state.msg) out += '<p class="wt-status-msg">' + esc(state.msg) + '</p>';
      if (state.error) out += '<p class="wt-status-msg is-err">' + esc(state.error) + '</p>';

      if (tokens.length) {
        out += '<div class="wt-table-wrap"><table class="wt-table"><thead><tr><th>Label</th><th>Prefix</th><th>Tools</th><th>Last sync</th><th></th></tr></thead><tbody>' +
          tokens.map(function(t){
            return '<tr><td>' + esc(t.label) + (t.revoked ? ' <span class="wt-badge is-incomplete_telemetry">Revoked</span>' : '') + '</td>' +
              '<td><code>' + esc(t.prefix) + '…</code></td>' +
              '<td>' + esc((t.toolsSeen || []).join(', ') || '—') + '</td>' +
              '<td>' + esc(formatAgo(t.lastUsedAt)) + '</td>' +
              '<td>' + (t.revoked ? '' : '<button type="button" class="btn-text danger wt-revoke" data-id="' + esc(t.id) + '">Revoke</button>') + '</td></tr>';
          }).join('') + '</tbody></table></div>';
      }
      out += '</section>';

      el.innerHTML = out;
      var form = el.querySelector('#wtTokenForm');
      if (form) form.addEventListener('submit', function(e){
        e.preventDefault();
        var label = el.querySelector('#wtTokenLabel').value.trim();
        if (!label) return;
        state.busy = true; state.error = ''; state.msg = ''; draw();
        callToken({ action: 'create', label: label }).then(function(res){
          state.busy = false;
          state.newToken = res.token || '';
          state.msg = 'Reporter token created.';
          state.data.tokens = [res.record].concat(state.data.tokens || []);
          draw();
        }).catch(function(err){
          state.busy = false; state.error = (err && err.message) || 'Could not create token.'; draw();
        });
      });
      el.querySelectorAll('.wt-revoke').forEach(function(b){
        b.addEventListener('click', function(){
          var id = b.getAttribute('data-id');
          state.busy = true; state.error = ''; draw();
          callToken({ action: 'revoke', id: id }).then(function(){
            state.busy = false;
            state.data.tokens = (state.data.tokens || []).map(function(t){ return t.id === id ? Object.assign({}, t, { revoked: true }) : t; });
            state.msg = 'Token revoked.';
            draw();
          }).catch(function(err){
            state.busy = false; state.error = (err && err.message) || 'Could not revoke token.'; draw();
          });
        });
      });
    }

    draw();
    callWorkload({ action: 'mine' }).then(function(res){
      state.loading = false; state.data = res; draw();
    }).catch(function(err){
      state.loading = false; state.error = (err && err.message) || 'Could not load workload.'; draw();
    });
  }

  function mountPerson(el, email){
    if (!el || !email) return;
    el.innerHTML = '<p class="proj-msg">Loading workload…</p>';
    callWorkload({ action: 'person', email: email }).then(function(res){
      el.innerHTML = summaryHtml(res, false);
    }).catch(function(err){
      el.innerHTML = '<p class="proj-msg">' + esc((err && err.message) || 'Cross-project workload is restricted to this person, their supervisors, PIs, and admins.') + '</p>';
    });
  }

  window.ProfileWorkload = { mountSelf: mountSelf, mountPerson: mountPerson };
})();
