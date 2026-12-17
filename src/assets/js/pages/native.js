// Setting up BOLD.OS native the first time (native.html; Settings › Sign-in): a password, then a passkey if they like, on the lab's
// Keycloak, which brings them back here (its kc_action). Changing them is in the profile's settings (profile-signin.js), where
// whoever has a password already is sent on to: this is also Keycloak's return address for that. What they have is asked of the server (nativeLogin, functions/logins.js), never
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

  function go(action){ location.href = BOLD.nativeStepUrl(st.realm, action); }
  // Setting it up now, in this tab (they had no password when they came).
  function first(on){ try { if (on) sessionStorage.setItem('boldNativeFirst', '1'); return sessionStorage.getItem('boldNativeFirst') === '1'; } catch (e){ return true; } }
  function leave(){ try { sessionStorage.removeItem('boldNativeFrom'); sessionStorage.removeItem('boldNativeFirst'); } catch (e){} location.href = from; }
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
      step(2, 'Add a passkey', st.passkey ? 'Signing in, choose “Try another way” to use it instead of your password.' : 'Optional. Your fingerprint, face or device PIN, instead of your password. Not on a shared computer.', st.passkey, st.passkey || !st.password ? '' : '<button type="button" class="ev-save nt-passkey">Add a passkey</button>') + '</ol>' +
      (st.password ? '<div class="event-form-actions"><button type="button" class="' + (all ? 'ev-save ' : '') + 'nt-leave">' + (all ? 'Done' : 'Finish without one') + '</button></div><p class="proj-meta">Come back any time: your profile’s settings.</p>'
        : st.required ? '<p class="proj-meta">BOLD.OS needs this before you go on. You may be asked to sign in to Slack first, to check it’s you.</p>'
        : '<div class="event-form-actions"><button type="button" class="nt-later">Later</button></div><p class="proj-meta">' + (st.until ? 'Needed from ' + esc(new Date(st.until).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })) + '. ' : '') + 'You may be asked to sign in to Slack first, to check it’s you.</p>');
  }
  function load(){
    error = ''; st = null; render();
    firebase.app().functions('europe-west2').httpsCallable('nativeLogin')({}).then(function(r){
      st = r.data || {};
      if (st.password) try { localStorage.setItem('boldNative:' + me, 'done'); } catch (e){}
      if (st.open && !st.password) first(true);
      else if (st.open && !first()) { try { sessionStorage.setItem('boldNativeSaid', asked); } catch (e){} location.replace('profile.html#settings'); return; }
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
