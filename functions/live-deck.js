// Shared pure live-deck model (functions/live-deck.js -> assets/js/live-deck.js):
// builds deterministic slide lists for both meeting modes directly on BOLD.OS:
//   - 'project': Project-specific weekly meeting (Overview -> 1 slide per member + custom notes -> Open Work & Discussion)
//   - 'pan':     5-minute Pan meeting summary (Pan Overview across linked projects -> 1-min digest per project -> Blockers)
// Automatically enriches slides with weekly work-tracking summaries/metrics if present,
// with zero hard dependency on work-tracking.
(function(root, factory){
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BoldLiveDeck = factory();
})(typeof self !== 'undefined' ? self : this, function(){
  'use strict';

  var DAY_MS = 86400000;
  var VIEWER_TTL_MS = 45000;
  var PAN_TIMER_MS = 5 * 60 * 1000;

  function lower(s){ return String(s || '').trim().toLowerCase(); }

  function isoWeekKey(ms){
    var d = new Date(typeof ms === 'number' ? ms : Date.now());
    var utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    var dayNum = utc.getUTCDay() || 7;
    utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
    var yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
    var weekNo = Math.ceil((((utc - yearStart) / DAY_MS) + 1) / 7);
    return utc.getUTCFullYear() + '-W' + String(weekNo).padStart(2, '0');
  }

  function validWeekKey(k){
    return /^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/.test(String(k || ''));
  }

  function prevWeekKeys(weekKey, count){
    var m = /^(\d{4})-W(\d{2})$/.exec(String(weekKey || ''));
    if (!m) return [];
    var year = Number(m[1]), week = Number(m[2]);
    var jan4 = new Date(Date.UTC(year, 0, 4));
    var dow = jan4.getUTCDay() || 7;
    var mondayW1 = Date.UTC(year, 0, 4 - (dow - 1));
    var start = mondayW1 + (week - 1) * 7 * DAY_MS;
    var out = [];
    for (var i = 0; i < count; i++) out.push(isoWeekKey(start - i * 7 * DAY_MS));
    return out;
  }

  // Filters live viewers with a fresh heartbeat (within VIEWER_TTL_MS), presenter first.
  function activeViewers(docs, presenterEmail, nowMs){
    var t = Number(nowMs) || Date.now();
    var pe = lower(presenterEmail);
    return (docs || []).filter(function(v){
      return v && v.email && Number(v.at) >= t - VIEWER_TTL_MS;
    }).map(function(v){
      return {
        email: lower(v.email),
        name: String(v.name || lower(v.email).split('@')[0]),
        at: Number(v.at) || 0,
        isPresenter: lower(v.email) === pe
      };
    }).sort(function(a, b){
      if (a.isPresenter !== b.isPresenter) return a.isPresenter ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  // Formats remaining countdown time as "MM:SS" or "+MM:SS" when overtime.
  function formatCountdown(timerEndsAt, nowMs){
    var end = Number(timerEndsAt) || 0;
    if (!end) return '05:00';
    var diffSec = Math.round((end - (Number(nowMs) || Date.now())) / 1000);
    var neg = diffSec < 0;
    var abs = Math.abs(diffSec);
    var mm = String(Math.floor(abs / 60)).padStart(2, '0');
    var ss = String(abs % 60).padStart(2, '0');
    return (neg ? '+' : '') + mm + ':' + ss;
  }

  function clampSlideIndex(index, total){
    var n = Math.max(1, Number(total) || 1);
    var i = Math.round(Number(index) || 0);
    return Math.max(0, Math.min(n - 1, i));
  }

  // Returns the member who presents on the very next slide (currentSlideIndex + 1), or null.
  function upNextMember(slides, currentSlideIndex){
    if (!Array.isArray(slides)) return null;
    var nextIdx = Math.round(Number(currentSlideIndex) || 0) + 1;
    var next = slides[nextIdx];
    if (!next || next.kind !== 'member' || !next.email) return null;
    return { email: lower(next.email), name: String(next.name || lower(next.email).split('@')[0]), slideIndex: nextIdx };
  }

  // Builds the ordered slide descriptors for a project-specific weekly meeting.
  function buildProjectSlides(o){
    o = o || {};
    var title = String(o.title || 'Project');
    var weekKey = String(o.weekKey || '');
    var members = Array.isArray(o.members) ? o.members : [];
    var boardCards = Array.isArray(o.boardCards) ? o.boardCards : [];
    var metric = o.metric || null;
    var summary = o.summary || null;
    var custom = Array.isArray(o.customSlides) ? o.customSlides.slice().sort(function(a, b){
      return (Number(a.order) || 0) - (Number(b.order) || 0) || (Number(a.at) || 0) - (Number(b.at) || 0);
    }) : [];

    var notesByEmail = {};
    var extraSlides = [];
    custom.forEach(function(s){
      if (!s) return;
      if (s.kind === 'member_note' && s.forEmail) {
        var e = lower(s.forEmail);
        if (!notesByEmail[e]) notesByEmail[e] = [];
        notesByEmail[e].push(s);
      } else {
        extraSlides.push(s);
      }
    });

    var slides = [];
    slides.push({
      id: 'team-overall',
      kind: 'team_overall',
      title: 'Team Overall',
      label: title + ' · Team Overall (' + weekKey + ')'
    });

    // Build member list from summary (if present) or workspace members/commitments
    var summaryByEmail = {};
    if (summary && Array.isArray(summary.members)) {
      summary.members.forEach(function(sm){ if (sm && sm.email) summaryByEmail[lower(sm.email)] = sm; });
    }
    var orderedMembers = members.length
      ? members
      : Object.keys(summaryByEmail).map(function(e){ return summaryByEmail[e]; });

    orderedMembers.forEach(function(m){
      var email = lower(m.email);
      if (!email) return;
      var sm = summaryByEmail[email] || null;
      var mm = (metric && metric.members && metric.members[email]) || null;
      var myCards = boardCards.filter(function(c){
        return c && Array.isArray(c.assigneeEmails) && c.assigneeEmails.map(lower).indexOf(email) >= 0;
      });
      var name = m.name || (sm && sm.name) || (mm && mm.name) || email;
      slides.push({
        id: 'member-' + email,
        kind: 'member',
        email: email,
        name: name,
        roles: (m.roles && m.roles.length ? m.roles : (sm && sm.roles) || []),
        committedHours: Number(m.committedHours || (mm && mm.committedHours) || 0),
        title: name + '’s Week',
        label: title + ' · ' + name,
        summaryMember: sm,
        metricMember: mm,
        cards: myCards,
        notes: notesByEmail[email] || []
      });
    });

    extraSlides.forEach(function(s, idx){
      slides.push({
        id: 'custom-' + (s.id || idx),
        kind: 'custom',
        title: s.title || 'Custom slide',
        label: title + ' · ' + (s.title || 'Slide'),
        slide: s
      });
    });

    slides.push({
      id: 'attention',
      kind: 'attention',
      title: 'Open Work & Discussion',
      label: title + ' · Open Work & Discussion'
    });
    return slides;
  }

  // Builds the concise 5-minute Pan meeting slide deck across linked projects (or a single project).
  function buildPanSlides(o){
    o = o || {};
    var title = String(o.title || 'Pan Meeting');
    var weekKey = String(o.weekKey || '');
    var linked = Array.isArray(o.linkedProjects) ? o.linkedProjects : [];
    var custom = Array.isArray(o.customSlides) ? o.customSlides.filter(function(s){ return s && s.kind === 'custom_slide'; }) : [];

    var slides = [];
    slides.push({
      id: 'pan-overview',
      kind: 'pan_overview',
      title: '5-Min Pan Overview',
      label: title + ' · 5-Minute Summary (' + weekKey + ')',
      linkedProjects: linked
    });

    linked.forEach(function(lp){
      slides.push({
        id: 'pan-proj-' + lp.pid,
        kind: 'pan_project',
        pid: lp.pid,
        title: lp.title || 'Project',
        label: title + ' · ' + (lp.title || 'Project'),
        project: lp
      });
    });

    custom.forEach(function(s, idx){
      slides.push({
        id: 'custom-' + (s.id || idx),
        kind: 'custom',
        title: s.title || 'Custom slide',
        label: title + ' · ' + (s.title || 'Slide'),
        slide: s
      });
    });

    slides.push({
      id: 'pan-attention',
      kind: 'pan_attention',
      title: 'Blockers & Decisions',
      label: title + ' · Blockers & Decisions',
      linkedProjects: linked
    });
    return slides;
  }

  return {
    VIEWER_TTL_MS: VIEWER_TTL_MS,
    PAN_TIMER_MS: PAN_TIMER_MS,
    isoWeekKey: isoWeekKey,
    validWeekKey: validWeekKey,
    prevWeekKeys: prevWeekKeys,
    activeViewers: activeViewers,
    formatCountdown: formatCountdown,
    clampSlideIndex: clampSlideIndex,
    upNextMember: upNextMember,
    buildProjectSlides: buildProjectSlides,
    buildPanSlides: buildPanSlides
  };
});
