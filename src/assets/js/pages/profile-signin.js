// Signing in, in your profile's settings (profile.html#settings): your BOLD.OS native password and passkey. They're kept on
// the lab's Keycloak, where each button goes and which comes back here (through native.html, its return address). What you have
// is asked of the server (nativeLogin, functions/logins.js). Only once Settings › Sign-in lets people use their email.
window.BoldProfileSignIn = (function(){
  var esc = BOLD.escapeHtml;
  var SAID = { success: 'Saved.', error: 'That didn’t work: try again.' };
  // Pure: st, the server's answer (null: not yet); said: how a step just ended.
  function html(email, st, said, error){
    var row = function(name, has, buttons){ return '<div class="ps-row"><span class="ps-name">' + name + '</span><span class="ps-state">' + has + '</span><span class="ps-do">' + buttons + '</span></div>'; };
    var b = function(cls, label, full){ return '<button type="button" class="btn-text ' + cls + '" aria-label="' + full + '">' + label + '</button>'; };
    return '<legend>Signing in</legend><p class="event-form-hint">With <strong>' + esc(email) + '</strong>: choose BOLD.OS native on the sign-in page.</p>' +
      (SAID[said] ? '<p class="' + (said === 'error' ? 'ev-error' : 'ak-note') + '" role="status">' + SAID[said] + '</p>' : '') +
      (error ? '<p class="ev-error" role="alert">' + esc(error) + ' <button type="button" class="btn-text ps-again">Try again</button></p>' : !st ? '<p class="proj-msg">Loading&hellip;</p>' :
        row('Password', st.password ? 'Set' : 'Not set', b('ps-password', st.password ? 'Change' : 'Choose one', st.password ? 'Change your password' : 'Choose a password')) +
        row('Passkey', st.passkey ? 'Added' : 'Your fingerprint, face or device PIN, instead of your password', b('ps-passkey', st.passkey ? 'Add another' : 'Add one', st.passkey ? 'Add another passkey' : 'Add a passkey') +
          (st.passkey ? '<a class="btn-text" aria-label="Remove a passkey, on Keycloak" href="' + esc(st.realm) + '/account/account-security/signing-in" target="_blank" rel="noopener">Remove</a>' : '')) +
        '<p class="event-form-hint">You may be asked to sign in to Slack first, to check it’s you.</p>');
  }
  function start(box){
    var me = '', st = null, error = '', said = '';
    try { said = sessionStorage.getItem('boldNativeSaid') || ''; sessionStorage.removeItem('boldNativeSaid'); } catch (e){}
    function draw(){ box.innerHTML = html(me, st, said, error); }
    function load(){
      error = ''; st = null; draw();
      firebase.app().functions('europe-west2').httpsCallable('nativeLogin')({}).then(function(r){ st = r.data || {}; box.hidden = !st.open; draw(); }).catch(function(err){
        console.error('[BOLD profile] reading how you sign in failed', err && err.code); error = 'Couldn’t reach the sign-in server.'; draw();
      });
    }
    box.addEventListener('click', function(e){
      var t = e.target.closest('button');
      if (!t) return;
      if (t.classList.contains('ps-again')) load();
      else if (t.classList.contains('ps-password')) location.href = BOLD.nativeStepUrl(st.realm, 'UPDATE_PASSWORD');
      else if (t.classList.contains('ps-passkey')) location.href = BOLD.nativeStepUrl(st.realm, 'webauthn-register-passwordless');
    });
    BOLD.onUser(function(user){
      box.hidden = true;
      if (!user || !(user.providerData || []).some(function(p){ return p && p.providerId === 'oidc.keycloak'; })) return;
      me = user.email || '';
      firebase.firestore(BOLD.getApp()).collection('settings').doc('signIn').get().then(function(s){
        var d = s.data() || {};
        if (!d.ownLogin || ['both', 'keycloak'].indexOf(d.mode) < 0) return;
        box.hidden = false; load();
      }).catch(function(err){ console.warn('[BOLD profile] reading the sign-in settings failed', err && err.code); });
    });
  }
  var box = document.getElementById('signInSettings');
  if (box && BOLD.getAuth()) start(box);
  return { html: html };
})();
