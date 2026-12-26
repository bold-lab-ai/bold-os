// Shared inline SVG histograms and visual helpers for BOLD.OS work tracking
// (used on project.html Progress tab, people.html Workload tab, profile.html, person.html, and Present Mode).
// Pure HTML/SVG generators using bold.css colour roles — zero external libraries.
(function(){
  'use strict';
  var esc = function(s){ return window.BOLD && BOLD.escapeHtml ? BOLD.escapeHtml(s) : String(s || '').replace(/[&<>"']/g, function(c){ return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]; }); };
  var WM = window.BoldWorkMetrics;

  var PALETTE = ['var(--accent)', 'var(--teal)', 'var(--green)', 'var(--plum)', 'var(--amber)', 'var(--brown)'];
  function projectColor(index){ return PALETTE[index % PALETTE.length]; }

  function fmtTokens(n){ return WM ? WM.formatTokens(n) : String(Math.round(n || 0)); }
  function fmtHours(h){ return WM ? WM.formatHours(h) : String(h || 0) + 'h'; }
  function flagLabel(f){ return WM ? WM.flagLabel(f) : String(f || ''); }

  function flagBadgeHtml(flag){
    var cls = flag || 'on_track';
    return '<span class="wt-badge is-' + esc(cls) + '">' + esc(flagLabel(cls)) + '</span>';
  }

  // ---------- 1. Per-Project Member Weekly Contribution Histogram ----------
  // mode: 'hours' | 'tokens' | 'github'
  function projectMemberHistogramHtml(metric, mode){
    mode = mode || 'hours';
    var map = (metric && metric.members) || {};
    var emails = Object.keys(map).sort(function(a, b){
      return (map[b].observedHours || 0) - (map[a].observedHours || 0) || (map[b].committedHours || 0) - (map[a].committedHours || 0);
    });
    if (!emails.length) return '<p class="wt-sub">No project members tracked yet.</p>';

    var rows = emails.map(function(e){ return Object.assign({ email: e }, map[e]); });
    var maxVal = 1;
    if (mode === 'hours') {
      maxVal = Math.max(8, rows.reduce(function(m, r){ return Math.max(m, r.observedHours || 0, r.committedHours || 0); }, 0));
    } else if (mode === 'tokens') {
      maxVal = Math.max(100000, rows.reduce(function(m, r){ return Math.max(m, (r.tokens && r.tokens.effective) || 0); }, 0));
    } else {
      maxVal = Math.max(6, rows.reduce(function(m, r){
        var g = r.github || {};
        return Math.max(m, (g.commits || 0) + (g.prsMerged || 0) * 3 + (g.prsReviewed || 0) * 2);
      }, 0));
    }

    var W = Math.max(560, rows.length * 98 + 64), H = 228, padL = 52, padR = 16, padT = 24, padB = 46;
    var chartW = W - padL - padR, chartH = H - padT - padB;
    var colW = chartW / rows.length;
    var barW = Math.min(54, colW * 0.56);

    var ticks = [0, 0.25, 0.5, 0.75, 1].map(function(f){
      var y = padT + chartH * (1 - f);
      var v = maxVal * f;
      var lbl = mode === 'hours' ? Math.round(v) + 'h' : mode === 'tokens' ? fmtTokens(v) : String(Math.round(v));
      return '<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" stroke="var(--line)"' + (f ? ' stroke-dasharray="3,3"' : '') + '/>' +
        '<text x="' + (padL - 8) + '" y="' + (y + 4) + '" text-anchor="end" fill="var(--muted)" font-size="12">' + esc(lbl) + '</text>';
    }).join('');

    var bars = rows.map(function(r, i){
      var cx = padL + colW * i + colW / 2;
      var x = cx - barW / 2;
      var val = 0, fill = 'var(--accent)', topLbl = '';
      var noRep = r.telemetry && !r.telemetry.tokenReporterActive && !r.observedHours;
      if (mode === 'hours') {
        val = r.observedHours || 0;
        var ratio = r.committedHours > 0 ? val / r.committedHours : 1;
        fill = noRep ? 'var(--muted)' : ratio >= 0.75 ? 'var(--green)' : ratio >= 0.4 ? 'var(--amber)' : 'var(--danger-text)';
        topLbl = fmtHours(val);
      } else if (mode === 'tokens') {
        val = (r.tokens && r.tokens.effective) || 0;
        fill = 'var(--teal)';
        topLbl = fmtTokens(val);
      } else {
        var g = r.github || {};
        val = (g.commits || 0) + (g.prsMerged || 0) * 3 + (g.prsReviewed || 0) * 2;
        fill = 'var(--plum)';
        topLbl = (g.prsMerged || 0) + 'PR · ' + (g.commits || 0) + 'c · ' + (g.prsReviewed || 0) + 'r';
      }
      var h = val > 0 ? Math.max(4, (val / maxVal) * chartH) : 0;
      var y = padT + chartH - h;

      var commitMark = '';
      if (mode === 'hours' && r.committedHours > 0) {
        var cy = padT + chartH - (r.committedHours / maxVal) * chartH;
        commitMark = '<line x1="' + (x - 6) + '" y1="' + cy + '" x2="' + (x + barW + 6) + '" y2="' + cy + '" stroke="var(--ink)" stroke-width="2" stroke-dasharray="4,2"/>' +
          '<circle cx="' + (x + barW + 6) + '" cy="' + cy + '" r="3" fill="var(--ink)"/>';
      }
      var first = String(r.name || r.email).split(' ')[0].slice(0, 12);
      var sub = noRep ? 'no reporter' : mode === 'hours' ? '/' + fmtHours(r.committedHours || 0) : ((r.roles && r.roles[0]) || '').slice(0, 10);
      return '<g>' +
        '<rect x="' + x + '" y="' + y + '" width="' + barW + '" height="' + h + '" rx="2" fill="' + fill + '" opacity="' + (noRep ? '0.4' : '0.9') + '"/>' +
        commitMark +
        '<text x="' + cx + '" y="' + Math.max(14, y - 6) + '" text-anchor="middle" fill="var(--ink)" font-size="12" font-weight="600">' + esc(topLbl) + '</text>' +
        '<text x="' + cx + '" y="' + (H - 22) + '" text-anchor="middle" fill="var(--ink)" font-size="12" font-weight="600">' + esc(first) + '</text>' +
        '<text x="' + cx + '" y="' + (H - 6) + '" text-anchor="middle" fill="var(--muted)" font-size="12">' + esc(sub) + '</text>' +
      '</g>';
    }).join('');

    var legend = mode === 'hours'
      ? '<div class="wt-legend">' +
          '<span class="wt-legend-item"><span class="wt-swatch" style="background:var(--green)"></span>Observed ≥ 75% of commitment</span>' +
          '<span class="wt-legend-item"><span class="wt-swatch" style="background:var(--amber)"></span>40–74%</span>' +
          '<span class="wt-legend-item"><span class="wt-swatch" style="background:var(--danger-text)"></span>&lt; 40%</span>' +
          '<span class="wt-legend-item"><span class="wt-dash-swatch"></span>Declared h/wk commitment</span>' +
        '</div>'
      : mode === 'tokens'
        ? '<p class="wt-sub" style="margin-top:8px">Effective tokens = input + output + reasoning + 0.1×cacheWrite + 0.02×cacheRead (deduplicated across local agents and lab proxy).</p>'
        : '<p class="wt-sub" style="margin-top:8px">GitHub throughput combining PRs merged (3×), PR reviews (2×), and filtered commits (1×).</p>';

    return '<div class="wt-chart-wrap"><svg class="wt-chart-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Per-member weekly contribution histogram">' + ticks + bars + '</svg></div>' + legend;
  }

  // ---------- 2A. Lab Distribution Histogram (% of Full-Time Expectations) ----------
  function distributionHistogramHtml(members, use4wk){
    var buckets = [
      { label: '<25%', min: 0, max: 25, count: 0, fill: 'var(--danger-text)' },
      { label: '25–50%', min: 25, max: 50, count: 0, fill: 'var(--amber)' },
      { label: '50–75%', min: 50, max: 75, count: 0, fill: 'var(--teal)' },
      { label: '75–100%', min: 75, max: 100, count: 0, fill: 'var(--green)' },
      { label: '100–125%', min: 100, max: 125, count: 0, fill: 'var(--accent)' },
      { label: '>125%', min: 125, max: 9999, count: 0, fill: 'var(--danger-text)' },
      { label: 'No telemetry', min: -1, max: -1, count: 0, fill: 'var(--muted)' }
    ];

    (members || []).forEach(function(m){
      if (m.workloadFlag === 'incomplete_telemetry') { buckets[6].count++; return; }
      var pct = Number(use4wk ? m.rolling4wkFullTimePct : m.fullTimePct) || 0;
      for (var i = 0; i < 6; i++) {
        if (pct >= buckets[i].min && pct < buckets[i].max) { buckets[i].count++; break; }
      }
    });

    var maxC = Math.max(3, buckets.reduce(function(a, b){ return Math.max(a, b.count); }, 0));
    var W = 680, H = 164, padL = 32, padR = 12, padT = 22, padB = 32;
    var cw = (W - padL - padR) / buckets.length, ch = H - padT - padB;
    var bw = Math.min(54, cw * 0.62);

    var bars = buckets.map(function(b, i){
      var cx = padL + i * cw + cw / 2;
      var h = b.count > 0 ? Math.max(4, (b.count / maxC) * ch) : 2;
      var y = padT + ch - h;
      return '<g>' +
        '<rect x="' + (cx - bw / 2) + '" y="' + y + '" width="' + bw + '" height="' + h + '" rx="2" fill="' + b.fill + '" opacity="' + (b.count ? '0.88' : '0.2') + '"/>' +
        '<text x="' + cx + '" y="' + (y - 6) + '" text-anchor="middle" fill="var(--ink)" font-size="12" font-weight="700">' + b.count + '</text>' +
        '<text x="' + cx + '" y="' + (H - 10) + '" text-anchor="middle" fill="var(--muted)" font-size="12">' + esc(b.label) + '</text>' +
      '</g>';
    }).join('');

    return '<div class="wt-chart-wrap"><svg class="wt-chart-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Distribution of members by percent of full-time expectations">' +
      '<line x1="' + padL + '" y1="' + (padT + ch) + '" x2="' + (W - padR) + '" y2="' + (padT + ch) + '" stroke="var(--line)"/>' +
      bars + '</svg></div>';
  }

  // ---------- 2B. Individual % of Full-Time Expectations (Stacked by Project + Meetings + External) ----------
  function stackedFteHistogramHtml(members, use4wk, selectedEmail){
    if (!members || !members.length) return '<p class="wt-sub">No member metrics match this filter yet.</p>';

    // Assign stable palette colors to distinct project titles across the dataset.
    var colorMap = { 'Meetings (lab & supervision)': 'var(--teal)', 'Other / external': 'var(--muted)' };
    var nextColor = 0;
    members.forEach(function(m){
      (m.projects || []).forEach(function(p){
        if (p.title && !colorMap[p.title]) { colorMap[p.title] = projectColor(nextColor++); }
      });
    });

    var maxPct = Math.max(135, members.reduce(function(acc, m){
      return Math.max(acc, (Number(use4wk ? m.rolling4wkFullTimePct : m.fullTimePct) || 0) + 15);
    }, 0));

    var rowH = 36, padL = 136, padR = 76, padT = 26, padB = 18;
    var W = 720, H = padT + members.length * rowH + padB;
    var chartW = W - padL - padR;

    var grid = [0, 50, 100, 125].filter(function(p){ return p <= maxPct; }).map(function(p){
      var x = padL + (p / maxPct) * chartW;
      var is100 = p === 100;
      return '<line x1="' + x + '" y1="' + (padT - 6) + '" x2="' + x + '" y2="' + (H - padB) + '" stroke="' + (is100 ? 'var(--ink)' : 'var(--line)') + '" stroke-width="' + (is100 ? '1.8' : '1') + '" stroke-dasharray="' + (is100 ? '5,3' : '3,3') + '"/>' +
        '<text x="' + x + '" y="' + (padT - 10) + '" text-anchor="middle" fill="' + (is100 ? 'var(--ink)' : 'var(--muted)') + '" font-size="12" font-weight="' + (is100 ? '700' : '400') + '">' + (is100 ? '100% FTE' : p + '%') + '</text>';
    }).join('');

    var rows = members.map(function(m, idx){
      var cap = Number(m.capacityHours) || 40;
      var totalPct = Number(use4wk ? m.rolling4wkFullTimePct : m.fullTimePct) || 0;
      var y = padT + idx * rowH + 6, bh = 22;
      var curX = padL;
      var segs = [];

      // Scale breakdown proportionally if viewing 4-week avg
      var weekObs = Number(m.totalObservedHours) || 0;
      var targetObs = Number(use4wk ? m.rolling4wkHours : m.totalObservedHours) || 0;
      var scale = weekObs > 0 ? (targetObs / weekObs) : 1;

      (m.projects || []).forEach(function(p){
        var h = (Number(p.observedHours) || 0) * scale;
        if (h > 0) segs.push({ label: p.title, h: h, fill: colorMap[p.title] || 'var(--accent)' });
      });
      var mtH = (Number(m.meetingsBucket && m.meetingsBucket.nonProjectHours) || 0) * scale;
      if (mtH > 0) segs.push({ label: 'Meetings (lab & supervision)', h: mtH, fill: colorMap['Meetings (lab & supervision)'] });
      var extH = (Number(m.externalBucket && m.externalBucket.observedHours) || 0) * scale;
      if (extH > 0) segs.push({ label: 'Other / external', h: extH, fill: colorMap['Other / external'] });

      var rects = segs.map(function(seg){
        var pct = (seg.h / cap) * 100;
        var sw = Math.max(2, (pct / maxPct) * chartW);
        var r = '<rect x="' + curX + '" y="' + y + '" width="' + sw + '" height="' + bh + '" fill="' + seg.fill + '" opacity="' + (m.workloadFlag === 'incomplete_telemetry' ? '0.45' : '0.9') + '"><title>' + esc(seg.label + ': ' + fmtHours(seg.h)) + '</title></rect>';
        curX += sw;
        return r;
      }).join('');

      var pctFill = m.workloadFlag === 'overworking' ? 'var(--danger-text)' : m.workloadFlag === 'underworking' ? 'var(--warn-text)' : m.workloadFlag === 'incomplete_telemetry' ? 'var(--muted)' : 'var(--ink)';
      var isSel = selectedEmail && m.email === selectedEmail;
      return '<g class="wt-fte-row" data-email="' + esc(m.email) + '" style="cursor:pointer">' +
        '<text x="' + (padL - 10) + '" y="' + (y + 15) + '" text-anchor="end" fill="var(--ink)" font-size="12" font-weight="' + (isSel ? '700' : '500') + '">' + esc(String(m.name || m.email).slice(0, 18)) + '</text>' +
        '<rect x="' + padL + '" y="' + y + '" width="' + chartW + '" height="' + bh + '" rx="2" fill="var(--wash)"/>' +
        rects +
        '<text x="' + (curX + 8) + '" y="' + (y + 15) + '" fill="' + pctFill + '" font-size="12" font-weight="700">' + totalPct + '%' + (m.workloadFlag === 'incomplete_telemetry' ? '*' : '') + '</text>' +
      '</g>';
    }).join('');

    var legendKeys = Object.keys(colorMap).slice(0, 8);
    var legend = '<div class="wt-legend">' + legendKeys.map(function(k){
      return '<span class="wt-legend-item"><span class="wt-swatch" style="background:' + colorMap[k] + '"></span>' + esc(k) + '</span>';
    }).join('') + '<span class="wt-legend-item">* Incomplete telemetry · Click any row to inspect</span></div>';

    return '<div class="wt-chart-wrap"><svg class="wt-chart-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Individual percent of full-time expectations across projects">' + grid + rows + '</svg></div>' + legend;
  }

  // ---------- 2C. Project Staffing Reality (Committed FTE vs. Observed FTE) ----------
  function projectStaffingChartHtml(projects){
    if (!projects || !projects.length) return '<p class="wt-sub">No active project staffing snapshots yet.</p>';
    var maxFte = Math.max(1.5, projects.reduce(function(a, p){ return Math.max(a, p.committedFte || 0, p.observedFte || 0); }, 0) * 1.15);
    var rowH = 44, padL = 156, padR = 148, padT = 24, padB = 14;
    var W = 720, H = padT + projects.length * rowH + padB;
    var chartW = W - padL - padR;

    var step = maxFte <= 2 ? 0.5 : 1.0;
    var ticks = [];
    for (var v = 0; v <= maxFte + 0.01; v += step) {
      var x = padL + (v / maxFte) * chartW;
      ticks.push('<line x1="' + x + '" y1="' + (padT - 4) + '" x2="' + x + '" y2="' + (H - padB) + '" stroke="var(--line)" stroke-dasharray="3,3"/>' +
        '<text x="' + x + '" y="' + (padT - 8) + '" text-anchor="middle" fill="var(--muted)" font-size="12">' + v.toFixed(1) + ' FTE</text>');
    }

    var rows = projects.map(function(p, i){
      var y = padT + i * rowH + 6;
      var cw = ((p.committedFte || 0) / maxFte) * chartW;
      var ow = ((p.observedFte || 0) / maxFte) * chartW;
      var ratio = Number(p.staffingDeliveryPct) || 0;
      var fill = ratio >= 80 ? 'var(--green)' : ratio >= 55 ? 'var(--amber)' : 'var(--danger-text)';
      var label = String(p.title || 'Untitled');
      if (label.length > 21) label = label.slice(0, 20) + '…';
      return '<g>' +
        '<text x="' + (padL - 10) + '" y="' + (y + 18) + '" text-anchor="end" fill="var(--ink)" font-size="12" font-weight="600">' + esc(label) + '</text>' +
        '<rect x="' + padL + '" y="' + y + '" width="' + Math.max(2, cw) + '" height="11" rx="2" fill="var(--line)"/>' +
        '<rect x="' + padL + '" y="' + (y + 14) + '" width="' + Math.max(p.observedFte > 0 ? 2 : 0, ow) + '" height="11" rx="2" fill="' + fill + '"/>' +
        '<text x="' + (Math.max(padL + cw, padL + ow) + 8) + '" y="' + (y + 20) + '" fill="var(--ink)" font-size="12" font-weight="600">' + (p.observedFte || 0).toFixed(2) + ' / ' + (p.committedFte || 0).toFixed(2) + ' FTE (' + ratio + '%)</text>' +
      '</g>';
    }).join('');

    var legend = '<div class="wt-legend">' +
      '<span class="wt-legend-item"><span class="wt-swatch" style="background:var(--line)"></span>Committed FTE (declared commitments ÷ 40h)</span>' +
      '<span class="wt-legend-item"><span class="wt-swatch" style="background:var(--green)"></span>Observed ≥ 80%</span>' +
      '<span class="wt-legend-item"><span class="wt-swatch" style="background:var(--amber)"></span>55–79%</span>' +
      '<span class="wt-legend-item"><span class="wt-swatch" style="background:var(--danger-text)"></span>Understaffed gap (&lt; 55%)</span>' +
    '</div>';

    return '<div class="wt-chart-wrap"><svg class="wt-chart-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Committed vs observed FTE per project">' + ticks.join('') + rows + '</svg></div>' + legend;
  }

  // ---------- 3. Personal 4-Week Trend Bars ----------
  function trendBarsHtml(trend){
    if (!trend || !trend.length) return '<p class="wt-sub">No weekly history yet.</p>';
    return '<div class="wt-trend">' + trend.map(function(t){
      var pct = Number(t.fullTimePct) || 0;
      var cls = pct > 120 ? ' is-over' : pct < 50 ? ' is-low' : '';
      var h = Math.min(100, Math.max(pct > 0 ? 6 : 2, Math.round(pct / 1.4)));
      return '<div class="wt-trend-col">' +
        '<div style="display:flex;justify-content:space-between;font-size:12px"><span style="color:var(--muted)">' + esc(String(t.weekKey).slice(-3)) + '</span><strong>' + pct + '%</strong></div>' +
        '<div class="wt-trend-bar-box"><div class="wt-trend-bar' + cls + '" style="height:' + h + '%"></div></div>' +
        '<div style="font-size:12px;color:var(--muted)">' + esc(fmtHours(t.observedHours)) + '</div>' +
      '</div>';
    }).join('') + '</div>';
  }

  window.BoldWorkCharts = {
    flagBadgeHtml: flagBadgeHtml,
    projectMemberHistogramHtml: projectMemberHistogramHtml,
    distributionHistogramHtml: distributionHistogramHtml,
    stackedFteHistogramHtml: stackedFteHistogramHtml,
    projectStaffingChartHtml: projectStaffingChartHtml,
    trendBarsHtml: trendBarsHtml
  };
})();
