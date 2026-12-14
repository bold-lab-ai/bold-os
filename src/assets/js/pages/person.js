// A member's page (person.html?id=<their Slack id>, linked from People): their details,
// as on their own profile (members/{email}, BoldJoin.factsHtml, with their group), their
// Tabs as on the profile: Details, Studies if they have any (studies/{email}), Projects
// (projectWorkspaces they're a member of, with their role and hours on each) and Connections. Read-only: each person edits their own on
// profile.html. The Slack id (the `people` roster) keeps email addresses out of links.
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
  var TABS = ['details', 'studies', 'projects', 'connections'];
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
  }
  window.addEventListener('hashchange', showTab);
  showTab();

  BOLD.onUser(function(user){
    if (!user) return;
    if (!id) { root.innerHTML = '<p class="proj-msg">No one chosen. <a href="people.html">See everyone</a>.</p>'; return; }
    db.collection('people').doc(id).get().then(function(p){
      if (!p.exists || !p.data().email) { root.innerHTML = '<p class="proj-msg">That person isn’t on BOLD.OS. <a href="people.html">See everyone</a>.</p>'; return; }
      var person = p.data(), email = String(person.email).toLowerCase();
      // Your own page is your profile.
      if (email === String(user.email || '').toLowerCase()) { location.replace('profile.html' + location.hash); return; }
      personEmail = email; viewer = String(user.email || '').toLowerCase(); showTab();
      document.getElementById('personName').innerHTML = esc(person.name || email) + (person.agent ? ' <span class="type-badge">AI</span>' : '');
      BOLD.photo.mount(document.getElementById('personPhoto'), id, person.name || 'Member');
      document.title = (person.name || 'Person') + ' | BOLD Lab';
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
        var first = (person.name || '').split(' ')[0];
        var gcal = 'https://calendar.google.com/calendar/render?' + new URLSearchParams({ action: 'TEMPLATE', add: email, text: first ? 'Meeting with ' + first : 'Meeting' });
        var actions = document.getElementById('personActions');
        actions.innerHTML = '<a class="btn-box is-primary" href="slack://user?team=' + BOLD.SLACK_TEAM + '&amp;id=' + encodeURIComponent(id) + '">Message me on Slack</a>' +
          (booking ? '<a class="btn-box" href="' + esc(booking) + '" target="_blank" rel="noopener">Book time with me</a>'
            : '<a class="btn-box" href="' + esc(gcal) + '" target="_blank" rel="noopener" title="Opens a new event in your Google Calendar with ' + esc(first || 'them') + ' invited; Find a time shows when they’re busy if they share their calendar with you">Find a time in Google Calendar</a>');
        // An AI agent has no Slack or calendar: it's tagged, in any conversation or comment.
        if (person.agent) actions.innerHTML = '';
        actions.hidden = !!person.agent;
        var projects = r[2].docs.map(function(d){ return { id: d.id, data: d.data() }; })
          .sort(function(a, b){ return String(a.data.title).localeCompare(String(b.data.title)); });
        root.innerHTML = m ? BoldJoin.factsHtml(m, { other: true, name: person.name || m.name, email: person.agent ? '' : email, group: BoldJoin.groupBadge(BoldJoin.groupOf(m)) })
            : BoldJoin.factsHtml({}, { other: true, name: person.name, email: email }) + '<p class="proj-msg">They haven’t added their details yet.</p>';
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
