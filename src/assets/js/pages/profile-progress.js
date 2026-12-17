// profile.html's completeness bar, under the name: how much of the profile is filled
// in, and links to what's left. Counts everything on it: name, email and the
// site-managed photo, their details and group (members/{email}; who invited them, except for PIs), their studies if they're a PhD or
// Master student (studies/{email}: working title, who supervises them, the meeting and
// the Slack channel), and their linked GitHub and Google accounts (profile.js says when
// those change: bold:accounts). A link to something in Your details or Studies opens
// that row, to edit; the photo links to its controls. "Profile complete." shows on the
// visit it's complete, then not on the next ones (remembered in this browser).
(function(){
  var esc = BOLD.escapeHtml;
  var box = document.getElementById('pfProgress');
  if (!box || !BOLD.getAuth() || !window.BoldJoin) return;
  var db;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return; }
  var STUDY_ROLES = ['PhD student', 'Master student'];
  var me = null, member, studies, unsubs = [], doneBefore = false, photoActive = false;
  var store = function(k, v){ try { if (v === undefined) return localStorage.getItem(k); if (v) localStorage.setItem(k, '1'); else localStorage.removeItem(k); } catch (e){ return null; } };

  function linked(id){
    var u = BOLD.getAuth().currentUser;
    return !!(u && (u.providerData || []).some(function(p){ return p && p.providerId === id; }));
  }

  // [label, done, tab, row] (no tab: done elsewhere, in Slack; row: the row of the tab to edit)
  function items(){
    var m = member || {}, s = studies || {}, has = function(k){ return !!String(m[k] || '').trim(); };
    var u = BOLD.getAuth().currentUser || {};
    var out = [
      ['Name', !!u.displayName, ''], ['Email', !!u.email, ''], ['Profile photo', photoActive, 'photo'],
      ['Group', !!member, 'details'], ['Pronouns', has('pronouns'), 'details', 'pronouns'],
      ['Role', has('role'), 'details', 'role'], ['Institution', has('institution'), 'details', 'institution'],
      // One field since 2026-10-26: who invited them. Not for PIs: nobody invited them.
      m.role === 'PI' ? null : ['Point of contact', has('contact') || !!(m.invitedBy && m.invitedBy.email), 'details', 'contact'],
      ['Research interests', has('interests'), 'details', 'interests'], ['Research pillars', !!(m.pillars || []).length, 'details', 'pillars'],
      ['Based in', has('basedIn'), 'details', 'basedIn'], ['Links', has('links'), 'details', 'links'], ['Feedback preference', has('feedback'), 'details', 'feedback'], ['Booking link', has('bookingUrl'), 'details', 'booking'],
      ['Start date', has('startDate'), 'details', 'dates'],
    ];
    out = out.filter(Boolean);
    if (BoldJoin.NO_END.indexOf(m.role) === -1) out.push(['End date', has('endDate'), 'details', 'dates']);
    // Not counted below the Calendar's level, where the Studies tab can't save (pages/studies.js).
    if ((STUDY_ROLES.indexOf(m.role) !== -1 || studies) && (BOLD.isFullWrite() || BOLD.can('calendar', 'view'))) {
      out.push(['Working title', !!String(s.title || '').trim(), 'studies', 'title'], ['Supervisors', !!(s.people || []).length, 'studies', 'people'],
        ['Supervision meeting', !!s.meeting, 'studies', 'meeting'], ['Supervision channel', !!s.channelUrl, 'studies', 'channel']);
    }
    out.push(['Link GitHub', linked('github.com'), 'linked-accounts'], ['Link Google', linked('google.com'), 'linked-accounts']);
    return out;
  }

  function render(){
    if (!me || member === undefined || studies === undefined) return;
    var all = items(), left = all.filter(function(i){ return !i[1]; });
    var pct = Math.round(100 * (all.length - left.length) / all.length);
    store('pfDone:' + me.email, !left.length);
    box.hidden = !left.length && doneBefore;
    if (box.hidden) return;
    box.innerHTML = '<div class="pf-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" aria-label="Profile complete">' +
        '<span style="width:' + pct + '%"></span></div>' +
      '<p class="pf-text">' + (left.length ? 'Profile ' + pct + '% complete. Still to add: ' + left.map(function(i){
          return i[2] ? '<a href="#' + i[2] + '" data-tab="' + i[2] + '"' + (i[3] ? ' data-row="' + i[3] + '"' : '') + '>' + esc(i[0]) + '</a>' : esc(i[0]) + ' (in Slack)';
        }).join(', ') + '.' : 'Profile complete.') + '</p>';
  }

  // A missing detail or study item opens its row of the tab, to fill in.
  box.addEventListener('click', function(e){
    var a = e.target.closest('a[data-tab]');
    if (!a) return;
    var tab = a.getAttribute('data-tab'), edit = { details: '.md-edit', studies: '.st-edit' }[tab];
    // The photo's controls are above the tabs: scrolled to, leaving the tab as it is.
    if (tab === 'photo') {
      e.preventDefault();
      var ctl = document.getElementById('photo'), btn = document.getElementById('replacePhoto');
      if (ctl) ctl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (btn && !btn.disabled) btn.focus({ preventScroll: true });
      return;
    }
    if (!edit) return;
    setTimeout(function(){
      var b = document.querySelector('#' + tab + ' ' + edit + '[data-edit="' + a.getAttribute('data-row') + '"]') || document.querySelector('#' + tab + ' ' + edit + ':not([data-edit])');
      if (b) b.click();
      var row = document.querySelector('#' + tab + ' .md-editor'), panel = row || document.getElementById(tab);
      if (panel) panel.scrollIntoView({ behavior: 'smooth', block: row ? 'center' : 'start' });
    }, 0);
  });
  document.addEventListener('bold:accounts', render);
  document.addEventListener('bold:photo', function(e){ photoActive = !!(e.detail && e.detail.state === 'active'); render(); });

  // Onboarding (Get started), until it's done: how far they are, and where to carry on.
  var ob = document.getElementById('pfOnboarding');
  function onboarding(){
    if (!ob || !window.BoldOnboarding) return;
    BoldOnboarding.load(function(s){
      ob.hidden = !s || s.done;
      if (!ob.hidden) ob.innerHTML = 'Your first steps at BOLD: ' + esc(BoldOnboarding.count(s)) + ' done. <a href="onboarding.html">Carry on</a>';
    });
  }

  BOLD.onUser(function(user){
    unsubs.forEach(function(u){ u(); }); unsubs = [];
    me = user && user.email ? { email: user.email.toLowerCase() } : null;
    member = undefined; studies = undefined; photoActive = false;
    if (!me) { box.hidden = true; if (ob) ob.hidden = true; return; }
    BOLD.photo.mine().then(function(data){ photoActive = !!(data.photo && data.photo.state === 'active'); render(); }).catch(function(){});
    onboarding();
    doneBefore = !!store('pfDone:' + me.email);
    unsubs.push(db.collection('members').doc(me.email).onSnapshot(function(s){ member = s.exists ? s.data() : null; render(); },
      function(){ member = null; render(); }));
    unsubs.push(db.collection('studies').doc(me.email).onSnapshot(function(s){ studies = s.exists ? s.data() : null; render(); },
      function(){ studies = null; render(); }));
  });
  BOLD.onAccess(function(){ render(); });
})();
