// This gate applies to the Problem Bank pages only. The server and Firestore
// recheck each operation, even after the page has opened.
(function(){
  'use strict';
  var providerId = 'oidc.keycloak';
  var failure = 'Keycloak could not confirm your membership. Use the same email as your BOLD OS account. If this continues, ask a BOLD administrator to check your group.';
  var gate = document.createElement('section');
  gate.id = 'bankGate';
  gate.hidden = true;
  document.getElementById('shell').before(gate);
  function hide(){
    gate.hidden = true;
    gate.replaceChildren();
    document.documentElement.classList.remove('bank-locked');
  }
  function show(body){
    gate.innerHTML = '<div class="gate-box"><h1>Problem Bank</h1>' + body + '</div>';
    document.documentElement.classList.add('bank-locked');
    gate.hidden = false;
  }
  function retry(message){
    show('<p role="alert">' + message + '</p><button type="button" class="auth-signin">Try again</button>');
    gate.querySelector('button').onclick = function(){ location.reload(); };
  }
  function prompt(user){
    if (window.BOLD_PREVIEW) {
      show('<p>Open the Problem Bank on the main BOLD OS site to use Keycloak.</p>');
      return;
    }
    var link = user && !user.providerData.some(function(p){ return p.providerId === providerId; });
    var label = link ? 'Link BOLD Keycloak' : 'Sign in with BOLD Keycloak';
    show('<p>' + (link ? 'Link your Keycloak account once to keep your BOLD OS projects and approval history.' :
      'Use your BOLD Keycloak account to see internal problems and work on verifiers.') + '</p>' +
      '<button class="auth-signin" id="bankKeycloak" type="button">' + label + '</button>' +
      (!user ? '<p class="gate-alt">First visit? Sign in with BOLD Slack once to link Keycloak.</p><button class="gate-signup-btn" type="button" id="bankSlack">Sign in with Slack</button>' : '') +
      '<p role="alert" id="bankError" hidden></p>');
    var button = document.getElementById('bankKeycloak'), message = document.getElementById('bankError');
    function failed(){ message.hidden = false; message.textContent = failure; }
    if (BOLD.redirectResult) BOLD.redirectResult.catch(failed);
    if (!user) document.getElementById('bankSlack').onclick = function(){ BOLD.signIn(failed); };
    button.onclick = async function(){
      button.disabled = true;
      message.hidden = true;
      try {
        var provider = new firebase.auth.OAuthProvider(providerId);
        ['openid','profile','email'].forEach(function(scope){ provider.addScope(scope); });
        if (link){
          if (!await BOLD.confirmAction({title:'Link Keycloak to this BOLD OS account?',always:true,go:'Link account',
            effects:['This adds Keycloak as a sign-in method for your existing BOLD OS profile. Use the same email for both accounts.']})) return;
          if (button !== document.getElementById('bankKeycloak')) return;
          await BOLD.link(provider);
        } else {
          var auth = BOLD.getAuth();
          if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) await auth.signInWithPopup(provider);
          else await auth.signInWithRedirect(provider);
        }
        // Only a local popup returns to this page without a reload.
        if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) location.reload();
      } catch (e) { failed(); }
      finally { button.disabled = false; }
    };
  }
  BOLD.onBankUser = function(accept){
    var epoch = 0;
    BOLD.onUser(async function(user){
      var id = ++epoch;
      accept(null);
      show('<p role="status">Checking access…</p>');
      var result;
      try {
        var check = firebase.app().functions('europe-west2').httpsCallable('problemBankAccess');
        result = (await check({})).data || {};
      } catch (e) {
        if (id === epoch) retry('Could not check Problem Bank access.');
        return;
      }
      if (id !== epoch) return;
      if (result.required === true && (!user || result.allowed !== true)) return prompt(user);
      if (typeof result.required !== 'boolean') return retry('Could not check Problem Bank access.');
      hide();
      if (user) accept(user);
    });
  };
})();
