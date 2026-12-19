// A member's page (person.html?id=<their Slack id>, linked from People): their details,
// as on their own profile (members/{email}, BoldJoin.factsHtml, with their group), their
// Tabs as on the profile: Details, Studies if they have any (studies/{email}), Projects
// (projectWorkspaces they're a member of, with their role and hours on each) and Connections. Each person edits their own on
// profile.html; a PI or admin changes a row of anyone's details here, with its pencil (BoldJoin.STAFF_ROWS). The Slack id (the `people` roster) keeps email addresses out of links.
// Buttons: Message me on Slack (slack://user, a DM in the app) and Book time with me
// (their `bookingUrl`; without one, Find a time in Google Calendar: a new event in your
// own calendar with their email as a guest).
// Two tabs, named by the #hash: Details and Connections (connections.js, drawn the
// first time it's shown).
(function(){
  var esc = BOLD.escapeHtml;
  var root = document.getElementById('person');
  if (!root || !BOLD.getAuth() || !window.BoldJoin) return;
  var db;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return; }
  var id = new URLSearchParams(location.search).get('id') || '';

  function projectUrl(w){ return 'project.html#id=' + encodeURIComponent(w.cardId) + (w.boardId ? '&board=' + encodeURIComponent(w.boardId) : ''); }

  function studiesHtml(s){
    var row = function(k, v){ return v ? '<div class="fact"><dt>' + k + '</dt><dd>' + v + '</dd></div>' : ''; };
    return '<dl class="facts">' +
      row('Degree', esc(s.degree || '')) + row('Working title', esc(s.title || '')) +
      row('People involved', (s.people || []).map(function(p){ return esc(p.name); }).join(', ')) +
      row('Meeting', s.meeting ? esc(meetingTextLocal(s.meeting)) + (s.meeting.link ? ' <span class="acct-handle">· own link</span>' : '') : '') + '</dl>';
  }

  // Every project they're on, with their role and hours (project-roles.js).
  function showProjects(list, email){
    var box = document.getElementById('personProjects');
    box.innerHTML = '<ul class="proj-list">' + (list.length ? list.map(function(w){
      return '<li><a class="proj-title" href="' + projectUrl(w.data) + '">' + esc(w.data.title || 'Untitled') + '</a><span class="proj-meta">Loading\u2026</span></li>';
    }).join('') : '<li><p class="proj-empty">None</p></li>') + '</ul>';
    BoldProjectRoles.fill(db, email, list.map(function(w, i){ return { pid: w.id, el: box.querySelectorAll('.proj-meta')[i] }; }));
  }

  var personEmail = '', viewer = '', drawn = false;

  // Their details: who it is (the roster's), their record, the form's choices, and the row being edited.
  var person = null, member = null, staff = false, opt = null, editing = '';
  function drawDetails(){
    if (!person) return;
    var o = { other: true, name: person.name || (member || {}).name, email: person.agent ? '' : personEmail };
    if (!member) { root.innerHTML = BoldJoin.factsHtml({}, o) + '<p class="proj-msg">They haven’t added their details yet.</p>'; return; }
    var edit = staff && opt && !person.agent;
    if (!edit) editing = '';
    root.innerHTML = BoldJoin.factsHtml(member, Object.assign(o, { group: BoldJoin.groupBadge(BoldJoin.groupOf(member)) },
      edit ? { edit: BoldJoin.STAFF_ROWS, editing: editing, editor: editing ? BoldJoin.editorHtml(editing, member, opt, { other: true }) : '' } : {}));
    var first = editing && root.querySelector('.md-editor input, .md-editor select');
    if (first) first.focus({ preventScroll: true });
  }
  // A new role adds them to its Slack channels, if it has any (settings/groups.roleChannels; onMemberGroup): asked first.
  function askRole(role){
    return db.collection('settings').doc('groups').get().then(function(s){
      var names = String((((s.exists && s.data()) || {}).roleChannels || {})[role] || '').split(/[\s,]+/).map(function(n){ return n.replace(/^#/, ''); }).filter(Boolean);
      if (!names.length) return true;
      var who = person.name || personEmail;
      return BOLD.confirmAction({ title: 'Change ' + who + '’s role to ' + role + '?', go: 'Change', effects: ['Add them to ' + names.map(function(n){ return '#' + n; }).join(', ') + ' on Slack'] });
    });
  }
  async function saveRow(button){
    var key = editing, err = root.querySelector('.ev-error'), got = BoldJoin.readRow(key, root, member, true), d = got.d;
    err.textContent = got.problem; err.hidden = !got.problem;
    if (got.problem) return;
    if (Object.keys(d).every(function(k){ return JSON.stringify(d[k]) === JSON.stringify(member[k] === undefined ? (Array.isArray(d[k]) ? [] : d[k] === false ? false : '') : member[k]); })) { editing = ''; drawDetails(); return; }
    button.disabled = true;
    try {
      if (d.role && !(await askRole(d.role))) { button.disabled = false; return; }
      d.updatedAt = Date.now();
      if (d.role) { d.roleBy = viewer; d.roleAt = d.updatedAt; }
      await db.collection('members').doc(personEmail).update(d);
      Object.assign(member, d);
      editing = ''; drawDetails();
    } catch (e) {
      console.error('[BOLD Person] saving their details failed', e);
      err.textContent = 'Couldn’t save — try again.'; err.hidden = false; button.disabled = false;
    }
  }
  root.addEventListener('click', function(e){
    var t = e.target.closest('button');
    if (!t || t.disabled) return;
    if (t.classList.contains('md-edit')) { editing = t.getAttribute('data-edit'); drawDetails(); }
    else if (t.classList.contains('md-cancel')) { editing = ''; drawDetails(); }
    else if (t.classList.contains('md-save')) saveRow(t);
  });
  // Enter in a row's box saves it.
  root.addEventListener('keydown', function(e){
    if (e.key !== 'Enter' || !e.target.matches('.md-editor input:not([type=checkbox]):not([type=radio])')) return;
    e.preventDefault(); root.querySelector('.md-save').click();
  });
  BOLD.onAccess(function(a){
    var now = !!(a.fullWrite && !a.viewAs);
    if (now === staff) return;
    staff = now;
    if (staff && !opt) BoldJoin.options(db, function(o){ opt = o; drawDetails(); });
    drawDetails();
  });

  var TABS = ['details', 'studies', 'projects', 'workload', 'connections'];
  var workloadDrawn = false;
  function showTab(){
    var want = location.hash.slice(1);
    if (TABS.indexOf(want) === -1 || (want === 'studies' && document.querySelector('#personTabs [href="#studies"]').hidden)) want = 'details';
    TABS.forEach(function(t){ document.getElementById(t).hidden = want !== t; });
    Array.prototype.forEach.call(document.querySelectorAll('#personTabs .guide-tab'), function(a){
      var on = a.getAttribute('href') === '#' + want;
      a.classList.toggle('is-current', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    if (want === 'connections' && personEmail && !drawn) {
      drawn = true;
      BoldConnections.mountPerson(document.getElementById('connectionsBody'), personEmail, viewer);
    }
    if (want === 'workload' && personEmail && !workloadDrawn && window.ProfileWorkload) {
      workloadDrawn = true;
      ProfileWorkload.mountPerson(document.getElementById('personWorkload'), personEmail);
    }
  }
  window.addEventListener('hashchange', showTab);
  showTab();

  BOLD.onUser(function(user){
    if (!user) return;
    if (!id) { root.innerHTML = '<p class="proj-msg">No one chosen. <a href="people.html">See everyone</a>.</p>'; return; }
    db.collection('people').doc(id).get().then(function(p){
      if (!p.exists || !p.data().email) { root.innerHTML = '<p class="proj-msg">That person isn’t on BOLD.OS. <a href="people.html">See everyone</a>.</p>'; return; }
      var found = p.data(), email = String(found.email).toLowerCase();
      // Your own page is your profile.
      if (email === String(user.email || '').toLowerCase()) { location.replace('profile.html' + location.hash); return; }
      person = null; editing = ''; personEmail = email; viewer = String(user.email || '').toLowerCase(); showTab();
      document.getElementById('personName').innerHTML = esc(found.name || email) + (found.agent ? ' <span class="type-badge">AI</span>' : '');
      BOLD.photo.mount(document.getElementById('personPhoto'), id, found.name || 'Member');
      document.title = (found.name || 'Person') + ' | BOLD Lab';
      return Promise.all([
        db.collection('members').doc(email).get(),
        db.collection('studies').doc(email).get(),
        db.collection('projectWorkspaces').where('members', 'array-contains', email).get(),
      ]).then(function(r){
        var m = r[0].exists ? r[0].data() : null, s = r[1].exists ? r[1].data() : null;
        // Message them (a DM in the Slack app) and book time: their booking link, or else a new
        // event in your own Google Calendar with them as a guest (its Find a time shows their
        // busy times only if they share their calendar with you).
        var booking = m && /^https:\/\/\S+$/.test(m.bookingUrl || '') ? m.bookingUrl : '';
        var first = (found.name || '').split(' ')[0];
        var gcal = 'https://calendar.google.com/calendar/render?' + new URLSearchParams({ action: 'TEMPLATE', add: email, text: first ? 'Meeting with ' + first : 'Meeting' });
        var actions = document.getElementById('personActions');
        actions.innerHTML = '<a class="btn-box is-primary" href="slack://user?team=' + BOLD.SLACK_TEAM + '&amp;id=' + encodeURIComponent(id) + '">Message me on Slack</a>' +
          (booking ? '<a class="btn-box" href="' + esc(booking) + '" target="_blank" rel="noopener">Book time with me</a>'
            : '<a class="btn-box" href="' + esc(gcal) + '" target="_blank" rel="noopener" title="Opens a new event in your Google Calendar with ' + esc(first || 'them') + ' invited; Find a time shows when they’re busy if they share their calendar with you">Find a time in Google Calendar</a>');
        // An AI agent has no Slack or calendar: it's tagged, in any conversation or comment.
        if (found.agent) actions.innerHTML = '';
        actions.hidden = !!found.agent;
        var projects = r[2].docs.map(function(d){ return { id: d.id, data: d.data() }; })
          .sort(function(a, b){ return String(a.data.title).localeCompare(String(b.data.title)); });
        person = found; member = m; drawDetails();
        showProjects(projects, email);
        if (s) { document.getElementById('personStudies').innerHTML = studiesHtml(s); document.querySelector('#personTabs [href="#studies"]').hidden = false; }
        showTab();
      });
    }).catch(function(err){
      console.error('[BOLD Person] loading failed', err);
      root.innerHTML = '<p class="proj-msg">Couldn’t load this person. Try reloading the page.</p>';
    });
  });
})();
