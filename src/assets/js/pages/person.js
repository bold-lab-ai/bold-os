// A member's page (person.html?id=<their Slack id>, linked from People): their details,
// as on their own profile (members/{email}, BoldJoin.factsHtml, with their group), their
// Tabs as on the profile: Details, Studies if they have any (studies/{email}), Projects
// (projectWorkspaces they're a member of: ongoing, planned, completed) and Connections.
// Each person edits their own on profile.html; a PI or admin gets a pencil on each detail
// row (Name, Email, Group and the approval's aside) that edits just that field in place
// (like the project's detail rows; their write, firestore.rules). The Slack id (the
// `people` roster) keeps email addresses out of links.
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
      row('Meeting', s.meeting ? esc(meetingText(s.meeting)) + (s.meeting.link ? ' <span class="acct-handle">· own link</span>' : '') : '') + '</dl>';
  }

  // Planned, Ongoing, In submission and Completed, as on the Projects page.
  function projectsHtml(list){
    return [['planned', 'Approved'], ['ongoing', 'Ongoing'], ['submission', 'In submission'], ['completed', 'Completed']].map(function(g){
      var items = list.filter(function(w){ return (w.group || 'ongoing') === g[0]; });
      return '<div class="proj-group"><h3>' + g[1] + '<span class="proj-count">' + (items.length || '') + '</span></h3><ul class="proj-list">' +
        (items.length ? items.map(function(w){
          return '<li><a class="proj-title" href="' + projectUrl(w) + '">' + esc(w.title || 'Untitled') + '</a></li>';
        }).join('') : '<li><p class="proj-empty">None</p></li>') + '</ul></div>';
    }).join('');
  }

  var person = null, member = null, personEmail = '', viewer = '', drawn = false;
  var staff = false, opt = null, editing = '';

  // The detail rows a PI's or admin's pencil edits (like the project's detail rows): the
  // row's label on BoldJoin.factsHtml → the record's field. Name, Email, Group (the
  // People page's badge) and Invited by have no pencil.
  var EDITABLE = { 'Pronouns': 'pronouns', 'Institution': 'institution', 'Based in': 'basedIn', 'Links': 'links',
    'Role': 'role', 'Point of contact': 'contact', 'Dates': 'dates', 'On the website': 'listOnWebsite',
    'Interests': 'interests', 'Pillars': 'pillars', 'Feedback': 'feedback', 'Booking link': 'bookingUrl' };

  // The pencil, the same everywhere a part of a page is edited in place (bold.js).
  function pencilHtml(key, label){
    return BOLD.pencilButton(' data-edit="' + key + '"', '', label, 'fact-edit');
  }

  // Just that field's input (the profile's form styles), with Save and Cancel.
  function editorHtml(key){
    var v = member || {};
    var inp = function(type, cls, val, max, ph){
      return '<input type="' + type + '" class="' + cls + '" maxlength="' + max + '" value="' + esc(val || '') + '"' + (ph ? ' placeholder="' + esc(ph) + '"' : '') + '>';
    };
    var out;
    if (key === 'role') {
      out = '<select class="ff-role" aria-label="Role at BOLD"><option value="">Choose…</option>' + BoldJoin.roleOptions(v.role, opt && opt.roles).map(function(r){
        return '<option' + (r === v.role ? ' selected' : '') + '>' + esc(r) + '</option>';
      }).join('') + '</select>';
    } else if (key === 'dates') {
      out = '<div class="jn-dates"><label>Start' + inp('date', 'ff-start', v.startDate, 10) + '</label><label>End' + inp('date', 'ff-end', v.endDate, 10) + '</label></div>';
    } else if (key === 'listOnWebsite') {
      out = '<label class="jn-check"><input type="checkbox" class="ff-list"' + (v.listOnWebsite ? ' checked' : '') + '> List them on the BOLD website</label>';
    } else if (key === 'pillars') {
      var pillars = (opt && opt.pillars) || BoldJoin.PILLARS;
      var have = v.pillars || [];
      var all = pillars.slice();
      have.forEach(function(p){ if (all.indexOf(p) === -1) all.unshift(p); });
      out = '<div class="ff-pillars">' + all.map(function(p){
        return '<label class="jn-check"><input type="checkbox" value="' + esc(p) + '"' + (have.indexOf(p) !== -1 ? ' checked' : '') + '> ' + esc(p) + '</label>';
      }).join('') + '</div>';
    } else if (key === 'feedback') {
      out = '<select class="ff-feedback" aria-label="How they like to receive feedback"><option value="">Choose…</option>' + BoldJoin.FEEDBACK.map(function(f){
        return '<option value="' + f[0] + '"' + (v.feedback === f[0] ? ' selected' : '') + '>' + esc(f[1]) + '</option>';
      }).join('') + '</select>';
    } else {
      var text = { pronouns: ['text', 40, 'e.g. she/her, they/them'], institution: ['text', 120, 'e.g. UCL, Oxford, Imperial'], basedIn: ['text', 120, 'e.g. London'],
        links: ['text', 500, 'https://…'], contact: ['text', 200, 'Who connects them to BOLD?'], interests: ['text', 300, 'e.g. reinforcement learning, world models'],
        bookingUrl: ['url', 300, 'https://calendar.app.google/…'] }[key];
      out = inp(text[0], 'ff-' + key, v[key], text[1], text[2]);
    }
    return '<div class="event-form join-form ff-form">' + out +
      '<div class="event-form-actions"><button type="button" class="ev-save fact-save">Save</button><button type="button" class="md-cancel fact-cancel">Cancel</button></div></div>';
  }

  function renderDetails(){
    if (!person) return;
    root.innerHTML = member
      ? BoldJoin.factsHtml(member, { other: true, name: person.name || member.name, email: personEmail, group: BoldJoin.groupBadge(BoldJoin.groupOf(member)) })
      : BoldJoin.factsHtml({}, { other: true, name: person.name, email: personEmail }) + '<p class="proj-msg">They haven’t added their details yet.</p>';
    if (!staff || !member) return;
    // A member without a role has no Role row: give them one, so it can be fixed.
    var hasRole = false;
    Array.prototype.forEach.call(root.querySelectorAll('.fact dt'), function(dt){ if (dt.textContent.trim() === 'Role') hasRole = true; });
    if (!hasRole) {
      var atBold = Array.prototype.filter.call(root.querySelectorAll('.md-group'), function(g){
        return g.querySelector('h3') && g.querySelector('h3').textContent.trim() === 'At BOLD';
      })[0];
      if (atBold && atBold.querySelector('.facts')) atBold.querySelector('.facts').insertAdjacentHTML('beforeend', '<div class="fact"><dt>Role</dt><dd></dd></div>');
    }
    Array.prototype.forEach.call(root.querySelectorAll('.fact'), function(f){
      var dt = f.querySelector('dt'), key = EDITABLE[dt.textContent.trim()];
      if (!key) return;
      f.querySelector('dd').innerHTML = editing === key ? editorHtml(key) : f.querySelector('dd').innerHTML + ' ' + pencilHtml(key, dt.textContent.trim());
    });
  }

  // A validation message under the open editor, without redrawing it (its values kept).
  function showErr(msg){
    var ed = root.querySelector('.ff-form');
    if (!ed) return;
    var p = ed.querySelector('.ff-error');
    if (!p) { p = document.createElement('p'); p.className = 'ev-error ff-error'; ed.appendChild(p); }
    p.textContent = msg;
  }

  // Saving writes just that field (firestore.rules: a PI's or admin's, those fields only);
  // a role change notes who and when (roleBy, roleAt), as the group does. A plain edit on
  // the site that tells nobody: no asking.
  function saveEdit(){
    var key = editing, r = root;
    var v = function(c){ var f = r.querySelector(c); return f ? f.value.trim() : ''; };
    var writes = {}, bad = '';
    if (key === 'dates') {
      var s = v('.ff-start'), en = v('.ff-end');
      if (en && s && en < s) bad = 'The end date is before the start date.';
      else { writes.startDate = s; writes.endDate = en; }
    } else if (key === 'listOnWebsite') {
      writes.listOnWebsite = !!(r.querySelector('.ff-list') || {}).checked;
    } else if (key === 'pillars') {
      writes.pillars = Array.prototype.map.call(r.querySelectorAll('.ff-pillars input:checked'), function(i){ return i.value; });
    } else if (key === 'role') {
      if (!v('.ff-role')) bad = 'Choose a role.'; else writes.role = v('.ff-role');
    } else if (key === 'bookingUrl') {
      var bv = v('.ff-bookingUrl');
      if (bv && !/^https:\/\/\S+$/.test(bv)) bad = 'The booking link starts with https://';
      else writes.bookingUrl = bv;
    } else {
      writes[key] = v('.ff-' + key);
    }
    if (bad) { showErr(bad); return; }
    var changed = Object.keys(writes).some(function(k){
      var was = member && member[k] !== undefined ? member[k] : '';
      return JSON.stringify(was) !== JSON.stringify(writes[k]);
    });
    if (!changed) { editing = ''; renderDetails(); return; }
    writes.updatedAt = Date.now();
    if (key === 'role') { writes.roleBy = viewer; writes.roleAt = Date.now(); }
    if (member) Object.assign(member, writes);
    editing = '';
    renderDetails();
    db.collection('members').doc(personEmail).update(writes)
      .catch(function(err){
        console.error('[BOLD Person] saving the details failed', err);
        // Back to what the record says.
        db.collection('members').doc(personEmail).get().then(function(s2){ member = s2.exists ? s2.data() : null; renderDetails(); });
      });
  }

  root.addEventListener('click', function(e){
    var t = e.target.closest('button');
    if (!t || t.disabled) return;
    if (t.classList.contains('fact-edit')) {
      editing = t.getAttribute('data-edit');
      renderDetails();
      var f = root.querySelector('.ff-form input, .ff-form select');
      if (f) f.focus();
      return;
    }
    if (t.classList.contains('fact-cancel')) { editing = ''; renderDetails(); return; }
    if (t.classList.contains('fact-save')) saveEdit();
  });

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
    viewer = String(user.email || '').toLowerCase();
    // The role and pillar choices on offer (the join form's), for the pencils' editors.
    BoldJoin.options(db, function(o){ opt = o; renderDetails(); });
    // A PI or admin (not viewing as another group) gets the pencils.
    BOLD.onAccess(function(a){ var f = !!(a && a.fullWrite && !a.viewAs); if (f !== staff) { staff = f; renderDetails(); } });
    db.collection('people').doc(id).get().then(function(p){
      if (!p.exists || !p.data().email) { root.innerHTML = '<p class="proj-msg">That person isn’t on BOLD.OS. <a href="people.html">See everyone</a>.</p>'; return; }
      var pd = p.data(), email = String(pd.email).toLowerCase();
      // Your own page is your profile.
      if (email === viewer) { location.replace('profile.html' + location.hash); return; }
      person = pd; personEmail = email; showTab();
      document.getElementById('personName').textContent = pd.name || email;
      BOLD.photo.mount(document.getElementById('personPhoto'), id, pd.name || 'Member');
      document.title = (pd.name || 'Person') + ' | BOLD Lab';
      return Promise.all([
        db.collection('members').doc(email).get(),
        db.collection('studies').doc(email).get(),
        db.collection('projectWorkspaces').where('members', 'array-contains', email).get(),
      ]).then(function(r){
        member = r[0].exists ? r[0].data() : null;
        var m = member, s = r[1].exists ? r[1].data() : null;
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
        actions.hidden = false;
        var projects = r[2].docs.map(function(d){ return d.data(); })
          .sort(function(a, b){ return String(a.title).localeCompare(String(b.title)); });
        renderDetails();
        document.getElementById('personProjects').innerHTML = projectsHtml(projects);
        if (s) { document.getElementById('personStudies').innerHTML = studiesHtml(s); document.querySelector('#personTabs [href="#studies"]').hidden = false; }
        showTab();
      });
    }).catch(function(err){
      console.error('[BOLD Person] loading failed', err);
      root.innerHTML = '<p class="proj-msg">Couldn’t load this person. Try reloading the page.</p>';
    });
  });
})();
