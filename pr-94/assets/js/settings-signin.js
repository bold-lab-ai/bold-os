// Settings › Sign-in: how people sign in to BOLD.OS, and BOLD's single login on the lab's Keycloak (functions/logins.js),
// all through the signIn function: a saved secret never comes back. BoldSignIn.mount(el, { nameOf }) puts it in `el`,
// which Settings keeps through its redraws, as the API keys (settings-keys.js).
window.BoldSignIn = (function(){
  var esc = BOLD.escapeHtml;
  var METHODS = [
    ['native', 'Native', function(d){ return 'Their email and a password, and a passkey if they add one. Keycloak must be set up for it first (<a href="https://github.com/bold-lab-ai/bold-os/blob/main/docs/KEYCLOAK.md#signing-in-without-slack" target="_blank" rel="noopener">how</a>).'; }],
    ['slack', 'Slack', function(){ return 'Their account on the BOLD Slack.'; }],
    ['google', 'Google', function(d){ return linked(d.google); }],
    ['github', 'GitHub', function(d){ return linked(d.github); }],
  ];
  function linked(n){ return 'Once linked on their profile: ' + many(n || 0, 'person has', 'people have') + '.'; }
  var APPROVALS = [
    ['inviter', 'Whoever invited them', 'Their yes is enough.'],
    ['staff', 'Whoever invited them, then a PI or admin', 'Their inviter confirms they know them, and a PI or admin approves.'],
  ];
  function many(n, one, some){ return n + ' ' + (n === 1 ? one : some); }
  function day(ms){ return new Date(ms || 0).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); }

  // Pure: how it all is (data: the signIn function's status) and what's open (st: { open, busy, error, note, pick }).
  function html(data, st, nameOf){
    if (!data) return '<p class="proj-msg">' + (st.error ? esc(st.error) : 'Loading&hellip;') + '</p>';
    var off = st.busy ? ' disabled' : '', on = data.mode !== 'slack';
    var said = (st.error ? '<p class="ev-error" role="alert">' + esc(st.error) + '</p>' : '') + (st.note ? '<p class="ak-note" role="status">' + esc(st.note) + '</p>' : '');
    var connection = '<fieldset class="md-group"><legend>Keycloak</legend><p class="proj-meta">The client BOLD.OS uses to make and update people’s logins: a service account with only the realm role manage-users.</p>' +
      '<ul class="ak-keys"><li class="ak-key"><div class="ak-line"><span class="ak-state">' + (data.url ? '<strong>' + esc(data.clientId) + '</strong><br><code>' + esc(data.url) + '</code><br><span class="proj-meta">Secret <code>••••' + esc(data.last4) + '</code> · ' + esc(nameOf(data.by)) + ', ' + esc(day(data.at)) + '</span>' : 'Not connected') + '</span>' +
      '<span class="ak-do"><button type="button" class="btn-text si-open"' + off + '>' + (data.url ? 'Change' : 'Connect') + '</button></span></div>' +
      (st.open ? '<div class="ak-form" data-no-draft>' +
        '<label>Realm’s address<input type="url" class="si-url" maxlength="300" autocomplete="off" spellcheck="false" placeholder="https://…/realms/bold" value="' + esc(data.url) + '"></label>' +
        '<label>Client ID<input type="text" class="si-client no-tags" maxlength="100" autocomplete="off" spellcheck="false" placeholder="bold-os-sync" value="' + esc(data.clientId) + '"></label>' +
        '<label>Client secret<input type="password" class="si-secret" maxlength="400" autocomplete="off" spellcheck="false" placeholder="' + (data.last4 ? 'Leave empty to keep ••••' + esc(data.last4) : '') + '"></label>' +
        '<div class="event-form-actions"><button type="button" class="ev-save si-save"' + off + '>Test and save</button><button type="button" class="si-cancel"' + off + '>Cancel</button></div></div>' : '') +
      '</li></ul><label class="si-mode"><input type="checkbox" class="si-manage"' + (on ? ' checked' : '') + (st.busy || (!data.url && !on) ? ' disabled' : '') + '> <span><strong>Keep everyone’s accounts there</strong><br><span class="proj-meta">For Native, the chat, the wiki and the other apps: made as people join, in their group, and turned off as they leave.</span></span></label></fieldset>';
    var m = data.methods, mode = '<fieldset class="md-group"><legend>Sign in with</legend><p class="proj-meta">Nobody signs up with these: people ask to join, and once they’re accepted, any of them opens their account.</p>' + METHODS.map(function(x){
      return '<label class="si-mode"><input type="checkbox" name="si-method" value="' + x[0] + '"' + (m[x[0]] ? ' checked' : '') + off + '> <span><strong>' + x[1] + '</strong><br><span class="proj-meta">' + x[2](data) + '</span></span></label>' + (x[0] !== 'native' || !m.native ? '' :
        data.until ? '<p class="si-setup">Everyone’s asked to choose a password; needed from <strong>' + esc(day(data.until)) + '</strong>. ' + data.native + ' of ' + data.wanted + ' have. <button type="button" class="btn-text si-unask"' + off + '>Stop asking</button></p>'
        : '<p class="si-setup"><label>Ask everyone to choose a password, needed from<input type="date" class="si-until" value="' + new Date((data.now || Date.now()) + 14 * 86400000).toISOString().slice(0, 10) + '"' + off + '></label> <button type="button" class="btn-text si-ask"' + off + '>Ask everyone</button></p>');
    }).join('') + '</fieldset>';
    var approval = '<fieldset class="md-group"><legend>Who approves someone joining BOLD</legend>' + APPROVALS.map(function(a){
      return '<label class="si-mode"><input type="radio" name="si-approval" value="' + a[0] + '"' + (a[0] === data.approval ? ' checked' : '') + off + '> <span><strong>' + a[1] + '</strong><br><span class="proj-meta">' + a[2] + '</span></span></label>';
    }).join('') + '</fieldset>';
    var left = data.wanted - data.made;
    var people = !on ? '' : '<fieldset class="md-group"><legend>People</legend><p>' + (left ? data.made + ' of ' + many(data.wanted, 'person has', 'people have') + ' a BOLD.OS native login.' : 'Everyone has a BOLD.OS native login (' + data.made + ').') + '</p>' +
      (data.noRecord ? '<p class="proj-meta">' + many(data.noRecord, 'of them uses', 'of them use') + ' BOLD.OS without a member record: they keep their access, as PAN-BOLD.</p>' : '') +
      (left ? '<div class="event-form-actions"><button type="button" class="ev-save si-make"' + off + '>' + (st.busy === 'make' ? 'Creating them…' : 'Create ' + many(left, 'BOLD.OS native login', 'BOLD.OS native logins')) + '</button></div>' : '') +
      (data.errors.length ? '<p class="proj-meta">Didn’t work; tried again each hour:</p><ul class="si-list">' + data.errors.map(function(e){ return '<li>' + esc(e.name) + ': ' + esc(e.error) + '</li>'; }).join('') + '</ul>' : '') + '</fieldset>';
    var unmatched = !on || !data.unmatched.length ? '' : '<fieldset class="md-group"><legend>Joined, not found on Slack</legend><p class="proj-meta">They haven’t joined the BOLD Slack yet, or did with another email. If they’re there, choose who they are.</p><ul class="si-list">' +
      data.unmatched.map(function(m){
        return '<li><strong>' + esc(m.name) + '</strong> <span class="proj-meta">' + esc(m.email) + ' · joined ' + esc(day(m.at)) + '</span>' +
          (st.pick === m.email ? '<div class="si-pick"><select class="si-who" aria-label="Who ' + esc(m.name) + ' is on Slack"' + off + '><option value="">Who they are on Slack…</option>' +
            data.strangers.map(function(p){ return '<option value="' + esc(p.slackId) + '">' + esc(p.name + ' (' + p.email + ')') + '</option>'; }).join('') + '</select>' +
            '<button type="button" class="btn-text si-unpick"' + off + '>Cancel</button></div>'
            : ' <button type="button" class="btn-text si-match" data-email="' + esc(m.email) + '"' + off + '>Find on Slack</button>') + '</li>';
      }).join('') + '</ul></fieldset>';
    return '<div class="event-form join-form">' + said + mode + connection + approval + people + unmatched + '</div>';
  }

  function mount(el, opts){
    var data = null, st = { open: false, busy: false, error: '', note: '', pick: '' }, loaded = false;
    var call = function(d){ return firebase.app().functions('europe-west2').httpsCallable('signIn', { timeout: 290000 })(d).then(function(r){ return r.data; }); };
    function $(c){ return el.querySelector(c); }
    function show(){ el.innerHTML = html(data, st, opts.nameOf); }
    function say(err, fallback){ return err && err.message && err.code !== 'functions/internal' ? err.message : fallback; }
    function load(){
      loaded = true;
      call({ action: 'status' }).then(function(d){ data = d; show(); }, function(err){
        console.error('[BOLD Settings] loading the sign-in settings failed', err && err.code); loaded = false; st.error = say(err, 'Couldn’t load how people sign in — reload to try again.'); show();
      });
    }
    function send(d, done){
      st.busy = true; st.error = st.note = '';
      Array.prototype.forEach.call(el.querySelectorAll('button, input, select'), function(b){ b.disabled = true; });
      return call(d).then(function(out){ data = out; st.busy = st.open = false; st.pick = ''; st.note = done; show(); }, function(err){
        console.error('[BOLD Settings] changing how people sign in failed', err && err.code);
        st.busy = false; st.error = say(err, 'Couldn’t do that — try again.'); show();
        if (st.open && d.action === 'connect') { $('.si-url').value = d.url; $('.si-client').value = d.clientId; $('.si-secret').value = d.secret; }
      });
    }
    function setMethod(m, yes){
      var name = METHODS.filter(function(x){ return x[0] === m; })[0][1], label = m === 'native' ? 'BOLD.OS native' : name, none = data.wanted - data.native;
      var effects = { native: yes ? ['Show BOLD.OS native on the sign-in page', 'Show Signing in in everyone’s profile settings, to choose a password and add a passkey'] : ['Take BOLD.OS native off the sign-in page and people’s profile settings', 'Passwords and passkeys already there are kept'],
        slack: yes ? ['Show Slack on the sign-in page'] : ['Take Slack off the sign-in page', 'Whoever has no password (' + none + ') chooses one with “Forgot your password?”, or uses Google or GitHub if they linked them'],
        google: yes ? ['Show Google on the sign-in page', 'Let whoever linked their Google account sign in with it'] : ['Take Google off the sign-in page'],
        github: yes ? ['Show GitHub on the sign-in page', 'Let whoever linked their GitHub account sign in with it'] : ['Take GitHub off the sign-in page'] }[m];
      BOLD.confirmAlways({ title: (yes ? 'Let people sign in with ' : 'Stop offering ') + label + '?', go: yes ? 'Let them' : 'Stop', effects: effects }).then(function(ok){ if (ok) send({ action: 'method', method: m, on: yes }, 'Changed.'); else show(); });
    }
    function setManage(yes){
      BOLD.confirmAlways({ title: yes ? 'Keep everyone’s accounts on Keycloak?' : 'Stop keeping the accounts on Keycloak?', go: yes ? 'Keep them' : 'Stop', effects: yes ?
        ['Make an account there for whoever joins, follow their group, and turn it off when they leave: for BOLD.OS native, the chat, the wiki and the other apps', 'Let only people who’ve joined BOLD make a BOLD.OS account. Whoever has one keeps it'] :
        ['Stop making and updating accounts there: those there stay as they are', 'Let anyone on the BOLD Slack make a BOLD.OS account again'] }).then(function(ok){ if (ok) send({ action: 'manage', on: yes }, 'Changed.'); else show(); });
    }
    function ask(){
      var v = $('.si-until').value, until = v ? new Date(v + 'T09:00').getTime() : 0;
      if (!until) { $('.si-until').focus(); return; }
      BOLD.confirmAlways({ title: 'Ask everyone to choose a password?', go: 'Ask everyone', effects: ['Show ' + many(data.wanted, 'person', 'people') + ' a page to choose a password, and add a passkey if they like, the next time they open BOLD.OS', 'Let them put it off a day at a time until ' + day(until) + '; from then on they need a password to go on', 'Nobody is signed out or messaged'], warn: 'Try it yourself first, from your profile: Settings › Signing in.' }).then(function(ok){ if (ok) send({ action: 'setup', until: until }, 'Asked: they’ll see it when they next open BOLD.OS.'); });
    }
    function setApproval(a){
      var effects = { inviter: ['Let whoever invited someone approve their request to join, alone', 'Requests already confirmed go back to their inviter to approve'],
        staff: ['Ask a PI or admin to approve each request to join, once their inviter confirms it', 'Message the PIs and admins on Slack when one is confirmed', 'Requests already waiting follow this too'] }[a];
      BOLD.confirmAlways({ title: 'Who approves someone joining: ' + APPROVALS.filter(function(x){ return x[0] === a; })[0][1].toLowerCase().replace('pi or', 'PI or') + '?', go: 'Change it', effects: effects }).then(function(ok){ if (ok) send({ action: 'approval', approval: a }, 'Changed.'); else show(); });
    }
    function make(){
      var left = data.wanted - data.made;
      BOLD.confirmAlways({ title: 'Create ' + many(left, 'BOLD.OS native login', 'BOLD.OS native logins') + '?', go: 'Create them', effects: ['Make an account on the lab’s Keycloak for ' + many(left, 'person', 'people') + ', tied to their Slack account and in their group', 'Link it to their BOLD.OS account, so it’s the same one whichever way they sign in', 'Nobody is told, and nothing changes for them until they use it'] }).then(function(ok){
        if (!ok) return;
        var failed = [];
        st.busy = 'make'; st.error = st.note = ''; show();
        (function next(){
          call({ action: 'make', failed: failed }).then(function(r){
            failed = failed.concat(r.failed);
            if (r.left && r.tried) { if ($('.si-make')) $('.si-make').textContent = 'Creating them… ' + r.left + ' left'; return next(); }
            send({ action: 'status' }, failed.length ? '' : 'Done.');
          }).catch(function(err){ st.busy = false; st.error = say(err, 'Couldn’t make them all — try again.'); show(); });
        })();
      });
    }
    function match(slackId){
      var m = data.unmatched.filter(function(x){ return x.email === st.pick; })[0], p = data.strangers.filter(function(x){ return x.slackId === slackId; })[0];
      if (!m || !p) return;
      BOLD.confirmAlways({ title: 'Is ' + m.name + ' ' + p.name + ' on Slack?', go: 'Yes, link them', effects: ['Make ' + p.name + '’s login on Slack (' + p.email + ') open ' + m.name + '’s account on BOLD.OS (' + m.email + ')'], warn: 'Check with them first: whoever has that Slack account gets theirs on BOLD.OS.' })
        .then(function(ok){ if (ok) send({ action: 'match', email: m.email, slackId: slackId }, 'Linked: their login is being made.'); else show(); });
    }
    el.addEventListener('change', function(e){
      if (e.target.name === 'si-method') setMethod(e.target.value, e.target.checked);
      else if (e.target.classList.contains('si-manage')) setManage(e.target.checked);
      else if (e.target.name === 'si-approval') setApproval(e.target.value);
      else if (e.target.classList.contains('si-who') && e.target.value) match(e.target.value);
    });
    el.addEventListener('click', function(e){
      var t = e.target.closest('button');
      if (!t || t.disabled) return;
      if (t.classList.contains('si-open')) { st.open = true; st.error = st.note = ''; show(); $('.si-url').focus(); }
      else if (t.classList.contains('si-cancel')) { st.open = false; st.error = ''; show(); }
      else if (t.classList.contains('si-save')) {
        var d = { action: 'connect', url: $('.si-url').value.trim(), clientId: $('.si-client').value.trim(), secret: $('.si-secret').value.trim() };
        var empty = !d.url ? '.si-url' : !d.clientId ? '.si-client' : !d.secret && !data.last4 ? '.si-secret' : '';
        if (empty) $(empty).focus(); else send(d, 'It works, and it’s saved.');
      }
      else if (t.classList.contains('si-make')) make();
      else if (t.classList.contains('si-ask')) ask();
      else if (t.classList.contains('si-unask')) send({ action: 'setup', until: 0 }, 'Nobody’s asked now. Passwords already chosen stay.');
      else if (t.classList.contains('si-match')) { st.pick = t.getAttribute('data-email'); st.error = st.note = ''; show(); $('.si-who').focus(); }
      else if (t.classList.contains('si-unpick')) { st.pick = ''; show(); }
    });
    show();
    return { show: function(){ if (!loaded) load(); if (!st.open && !st.busy && !st.pick) show(); } };
  }
  return { mount: mount, html: html };
})();
