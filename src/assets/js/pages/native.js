// Set up BOLD.OS native (native.html; Settings › Sign-in): a password, then a passkey if they like, on the lab's Keycloak,
// which brings them back here (its kc_action). What they have is asked of the server (nativeLogin, functions/logins.js), never
// taken from the address. Everyone who hasn't a password is sent here once it's switched on (bold.js nativeSetup).
(function(){
  var esc = BOLD.escapeHtml, main = document.getElementById('nativeSetup');
  if (!main || !BOLD.getAuth()) return;
  var me = null, st = null, error = '';
  // Where they were: a page of BOLD.OS, never elsewhere.
  var from = new URLSearchParams(location.search).get('from') || '';
  try { if (from) sessionStorage.setItem('boldNativeFrom', from); else from = sessionStorage.getItem('boldNativeFrom') || ''; } catch (e){}
  from = /^[\w-]+\.html([?#][^\s]*)?$/.test(from) && !/^native\.html/.test(from) ? from : 'index.html';
  var asked = new URLSearchParams(location.search).get('kc_action_status') || '';
  if (/[?&](code|state|kc_action_status|error)=/.test(location.search)) history.replaceState(null, '', location.pathname);

  // Keycloak's page for one step (UPDATE_PASSWORD, webauthn-register-passwordless), signing them in with Slack first if
  // need be. It comes back with a sign-in code nobody uses: they're signed in to BOLD.OS already.
  function go(action){
    var q = { client_id: 'bold-os', redirect_uri: location.origin + location.pathname, response_type: 'code', scope: 'openid', kc_idp_hint: 'slack', kc_action: action };
    location.href = st.realm + '/protocol/openid-connect/auth?' + Object.keys(q).map(function(k){ return k + '=' + encodeURIComponent(q[k]); }).join('&');
  }
  function leave(){ try { sessionStorage.removeItem('boldNativeFrom'); } catch (e){} location.href = from; }
  function step(n, title, text, done, buttons){
    return '<li class="nt-step' + (done ? ' is-done' : '') + '"><h2>' + (done ? '<span class="nt-tick" role="img" aria-label="Done:">✓</span> ' : '') + title + '</h2><p class="proj-meta">' + text + '</p>' + (buttons ? '<div class="event-form-actions">' + buttons + '</div>' : '') + '</li>';
  }
  function render(){
    if (!me) { main.innerHTML = ''; return; }
    if (!st) { main.innerHTML = error ? '<p class="ev-error" role="alert">' + esc(error) + '</p><div class="event-form-actions"><button type="button" class="ev-save nt-again">Try again</button><button type="button" class="nt-leave">Not now</button></div>' : '<p class="proj-msg">Loading&hellip;</p>'; return; }
    if (!st.open) { main.innerHTML = '<p>There’s nothing to set up yet.</p><div class="event-form-actions"><button type="button" class="ev-save nt-leave">Back to BOLD.OS</button></div>'; return; }
    var all = st.password && st.passkey;
    main.innerHTML = (asked === 'error' ? '<p class="ev-error" role="alert">That didn’t work: try again.</p>' : '') + '<ol class="nt-steps">' +
      step(1, 'Choose a password', 'For <strong>' + esc(me) + '</strong>. At least 12 characters.', st.password, st.password ? '' : '<button type="button" class="ev-save nt-password">Choose a password</button>') +
      step(2, 'Add a passkey', st.passkey ? 'Next time, your fingerprint, face or device PIN is enough.' : 'Optional. Then your fingerprint, face or device PIN is enough. Not on a shared computer.', st.passkey, st.passkey || !st.password ? '' : '<button type="button" class="ev-save nt-passkey">Add a passkey</button>') + '</ol>' +
      (st.password ? '<div class="event-form-actions"><button type="button" class="' + (all ? 'ev-save ' : '') + 'nt-leave">' + (all ? 'Done' : 'Finish without one') + '</button></div><p class="proj-meta">Change them any time: your profile, under Linked accounts.</p>'
        : st.required ? '<p class="proj-meta">BOLD.OS needs this before you go on. You may be asked to sign in to Slack first, to check it’s you.</p>'
        : '<div class="event-form-actions"><button type="button" class="nt-later">Later</button></div><p class="proj-meta">' + (st.until ? 'Needed from ' + esc(new Date(st.until).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })) + '. ' : '') + 'You may be asked to sign in to Slack first, to check it’s you.</p>');
  }
  function load(){
    error = ''; st = null; render();
    firebase.app().functions('europe-west2').httpsCallable('nativeLogin')({}).then(function(r){
      st = r.data || {};
      if (st.password) try { localStorage.setItem('boldNative:' + me, 'done'); } catch (e){}
      render();
    }).catch(function(err){ console.error('[BOLD native] checking failed', err && err.code); error = 'Couldn’t reach the sign-in server. Nothing is wrong with your account.'; render(); });
  }
  main.addEventListener('click', function(e){
    var t = e.target.closest('button');
    if (!t) return;
    if (t.classList.contains('nt-password')) go('UPDATE_PASSWORD');
    else if (t.classList.contains('nt-passkey')) go('webauthn-register-passwordless');
    else if (t.classList.contains('nt-again')) load();
    else if (t.classList.contains('nt-later') || t.classList.contains('nt-leave')) {
      // Asked again tomorrow (bold.js nativeSetup). A server that can't be reached doesn't keep anyone out.
      if (!(st && st.password)) try { localStorage.setItem('boldNative:' + me, String(Date.now() + 86400000)); } catch (x){}
      leave();
    }
  });
  BOLD.onUser(function(u){ me = u ? String(u.email || '').toLowerCase() : null; if (me) load(); else render(); });
})();
