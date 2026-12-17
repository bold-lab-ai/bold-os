(function(){
  var escapeHtml = BOLD.escapeHtml;

  // The masthead, gate and sidebar are bold.js's; this page only fills in the profile.
  if (!BOLD.getAuth()) return;

  /* ---------- profile ---------- */
  var el = function(id){ return document.getElementById(id); };

  // Cloud Function results are cached per person in localStorage: shown at
  // once on open, refetched only once older than CACHE_TTL_MS (and cleared
  // on sign-out). If a refetch fails, the cached copy stays on screen.
  var CACHE_TTL_MS = 15 * 60 * 1000;
  var CACHE_PREFIX = 'boldProfile:';

  function cacheGet(key){
    try { return JSON.parse(localStorage.getItem(CACHE_PREFIX + key) || 'null'); } catch (e) { return null; }
  }
  function cachePut(key, data){
    try { localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ t: Date.now(), d: data })); } catch (e){}
  }
  var photoId = '', photoBusy = false, photoState = 'missing';
  function photoButtons(){
    var allowed = BOLD.can('profile', 'edit');
    [['replacePhoto', !!photoId, 'Your Slack account is not in the member roster'],
     ['removePhoto', !!photoId && photoState === 'active', 'No photo to remove'],
     ['slackPhoto', !!photoId, 'Your Slack account is not in the member roster']].forEach(function(x){
      var b = el(x[0]); b.disabled = photoBusy || !allowed || !x[1];
      b.title = photoBusy ? 'Photo update in progress' : !allowed ? BOLD.cannotReason('profile', 'edit') : x[1] ? '' : x[2];
    });
  }
  BOLD.onAccess(photoButtons);
  function loadPhoto(user){
    if (!user) return;
    BOLD.photo.mountOwn(el('profilePhoto'), user.displayName || '').then(function(data){
      photoId = data.slackId || '';
      photoState = (data.photo || {}).state || 'missing';
      photoButtons();
    }).catch(function(){
      el('photoMessage').textContent = 'Could not load your photo.';
      photoButtons();
    });
  }
  function photoMessage(action, result, state){
    if (action === 'slack' && result === 'no-slack-photo') return 'Your Slack profile has no photo of its own' + (state === 'active' ? ': your photo here stays.' : ', so your initials stay.');
    if (action === 'slack' && result === 'active') return 'Now using your Slack photo.';
    if (action === 'replace' && result === 'active') return 'Photo updated.';
    if (action === 'remove') return 'Photo removed. Your initials show instead.';
    return state === 'active' ? 'Photo unchanged.' : 'Using initials.';
  }
  function photoAction(action, image){
    photoBusy = true; photoButtons(); el('photoMessage').textContent = 'Updating photo…';
    var result = '';
    BOLD.photo.call({ action: action, image: image }).then(function(data){
      photoId = data.slackId || photoId;
      result = (data.result || {}).state || '';
      BOLD.photo.clear(photoId);
      var user = me();
      BOLD.photo.mountOwn(document.querySelector('#authRegion .mast-avatar'), (user && user.displayName) || '').catch(function(){});
      return BOLD.photo.mountOwn(el('profilePhoto'), (user && user.displayName) || '');
    }).then(function(data){
      photoState = (data.photo || {}).state || 'missing';
      // What the server did (result), not only what's there now.
      el('photoMessage').textContent = photoMessage(action, result, photoState);
    }).catch(function(err){
      el('photoMessage').textContent = (err && err.message) || 'Could not update photo.';
    }).finally(function(){ photoBusy = false; photoButtons(); });
  }
  el('replacePhoto').addEventListener('click', function(){ el('photoFile').click(); });
  el('photoFile').addEventListener('change', function(){
    var file = this.files && this.files[0]; this.value = '';
    if (!file) return;
    if (file.size > 256 * 1024 || !/^image\/(jpeg|png|webp)$/.test(file.type)) {
      el('photoMessage').textContent = 'Choose a JPEG, PNG or WebP image up to 256 KB.'; return;
    }
    var reader = new FileReader();
    reader.onload = function(){ photoAction('replace', String(reader.result).split(',')[1]); };
    reader.onerror = function(){ el('photoMessage').textContent = 'Could not read that file.'; };
    reader.readAsDataURL(file);
  });
  el('removePhoto').addEventListener('click', function(){ photoAction('remove'); });
  el('slackPhoto').addEventListener('click', function(){ photoAction('slack'); });
  function cacheClear(){
    try {
      Object.keys(localStorage).forEach(function(k){ if (k.indexOf(CACHE_PREFIX) === 0) localStorage.removeItem(k); });
    } catch (e){}
  }

  // Renders from cache if any, then calls the function only if there's no
  // fresh cache. onError only fires when there was nothing cached to show.
  function loadCached(fn, email, render, onError){
    var key = fn + ':' + email.toLowerCase();
    var hit = cacheGet(key);
    if (hit) render(hit.d);
    var age = hit ? Math.round((Date.now() - hit.t) / 1000) : null;
    if (hit && Date.now() - hit.t < CACHE_TTL_MS) { console.info('[BOLD Lab] ' + fn + ': cache hit (' + age + 's old), no call'); return; }
    var call;
    try { call = firebase.app().functions('europe-west2').httpsCallable(fn); }
    catch (e) { if (!hit) onError(e); return; }
    var t0 = performance.now();
    call().then(function(res){
      var data = res.data || {};
      console.info('[BOLD Lab] ' + fn + ': fetched in ' + Math.round(performance.now() - t0) + 'ms (' + (hit ? 'stale cache shown ' + age + 's old' : 'no cache') + ')');
      cachePut(key, data);
      render(data);
    }).catch(function(err){
      console.error('[BOLD Lab] ' + fn + ' failed', err);
      if (!hit) onError(err);
    });
  }

  // Institution, role, supervisor, research interests, start date, ... —
  // the caller's own Slack custom profile fields (getMyProfile), handed to
  // member-details.js, which shows them with "Your details" (BOLD.slackFields,
  // event bold:slackfields). Silent on failure: the page is complete without them.
  function renderSlackFacts(data){
    renderSlackAccount(data.slack);
    BOLD.slackFields = data.fields || [];
    document.dispatchEvent(new Event('bold:slackfields'));
  }

  function renderIdentity(name, email){
    el('profileName').textContent = name || email || 'Profile';
  }

  /* ---------- GitHub ---------- */
  // Linking GitHub to this sign-in (BOLD.link) proves the account is theirs;
  // linkGithub (functions/index.js) then invites it to bold-lab-ai and reports
  // the membership: active, pending (invited, not yet accepted) or failed.
  var ORG = 'https://github.com/orgs/bold-lab-ai';
  var ghError = '', ghBusy = false;
  var GH_ERRORS = {
    'auth/credential-already-in-use': 'That GitHub account is already linked to another BOLD.OS account.',
    'auth/provider-already-linked': 'A GitHub account is already linked.',
    'auth/popup-closed-by-user': '',
    'auth/cancelled-popup-request': '',
  };
  function ghMessage(err){
    var code = err && err.code;
    return code in GH_ERRORS ? GH_ERRORS[code] : 'Couldn’t link GitHub — try again.';
  }
  function providerOf(user, id){
    return ((user && user.providerData) || []).filter(function(p){ return p && p.providerId === id; })[0] || null;
  }
  function hasGithub(user){ return !!providerOf(user, 'github.com'); }
  function me(){ return BOLD.getAuth() && BOLD.getAuth().currentUser; }

  // An account on another platform: its name (linking to the profile there),
  // handle and a note. a: { name, url, handle, note }.
  function accountHtml(a){
    var name = escapeHtml(a.name || a.handle || '');
    return '<span class="acct">' +
      '<span class="acct-text"><span class="acct-name">' + (a.url ? '<a href="' + escapeHtml(a.url) + '" target="_blank" rel="noopener">' + name + '</a>' : name) +
      (a.handle && a.handle !== a.name ? ' <span class="acct-handle">@' + escapeHtml(a.handle) + '</span>' : '') + '</span>' +
      (a.note ? '<span class="acct-note">' + a.note + '</span>' : '') + '</span></span>';
  }

  // Slack, the account they sign in with; its handle and profile come from getMyProfile.
  function renderSlackAccount(slack){
    var user = me(), p = providerOf(user, 'oidc.slack');
    el('slackAccount').innerHTML = accountHtml({
      name: (user && user.displayName) || (p && p.displayName) || '',
      handle: slack && slack.handle, url: slack && slack.url, note: 'Signed in with Slack',
    });
  }

  // Their own BOLD.OS native login (Settings › Sign-in, functions/logins.js): a passkey or password, added on Keycloak's page. Only once
  // it's on, and for whoever has an account there.
  function showOwnLogin(user){
    var row = el('ownLogin'); row.hidden = true;
    if (!user || !providerOf(user, 'oidc.keycloak')) return;
    firebase.firestore(BOLD.getApp()).collection('settings').doc('signIn').get().then(function(s){
      var url = ((s.data() || {}).ownLogin || {}).account || '';
      if (!/^https:\/\//.test(url)) return;
      el('ownLoginEmail').textContent = user.email || 'your email';
      el('ownLoginLink').href = url; row.hidden = false;
    }).catch(function(err){ console.warn('[BOLD Lab] reading the BOLD.OS native login failed', err && err.code); });
  }

  // The GitHub login of a linked account, from GitHub's public API (no token),
  // so the account shows even if the org check fails.
  var ghLogin = {};
  function githubLogin(id){
    if (ghLogin[id] !== undefined) return Promise.resolve(ghLogin[id]);
    return fetch('https://api.github.com/user/' + encodeURIComponent(id)).then(function(r){ return r.ok ? r.json() : {}; })
      .then(function(j){ ghLogin[id] = j.login || ''; return ghLogin[id]; }).catch(function(){ return ''; });
  }

  // The GitHub row of the linked accounts: the account and its bold-lab-ai
  // membership, with the button to link or unlink it.
  // The completeness bar (profile-progress.js) counts linked accounts: tell it when they change.
  function accountsChanged(){ document.dispatchEvent(new Event('bold:accounts')); }

  function renderGithub(link){
    accountsChanged();
    var box = el('githubBody');
    var off = ghBusy ? ' disabled' : '';
    var err = ghError ? '<span class="gh-error">' + escapeHtml(ghError) + '</span>' : '';
    // Everyone joins the org and reads every repository; BOLD-internal and above write to all of them,
    // everyone else to their projects' (linkGithub, #214).
    var writesAll = ['internal', 'staff', 'exec'].indexOf(BOLD.myGroup()) >= 0;
    if (!link) {
      box.innerHTML = '<span class="gh-line">Not linked. Linking it invites you to bold-lab-ai: you read every repository, and write to ' + (writesAll ? 'all of them' : 'your projects\u2019') + '.</span>' + err +
        '<span class="gh-actions"><button type="button" class="btn-box is-primary gh-link"' + off + '>Link GitHub</button></span>';
      return;
    }
    var p = providerOf(me(), 'github.com');
    var login = link.github || (p && ghLogin[p.uid]) || '';
    var status = link.status === 'active' ? 'Member of bold-lab-ai' :
      link.status === 'pending' ? 'Invited to bold-lab-ai: <a href="' + ORG + '/invitation" target="_blank" rel="noopener">accept the invitation</a>' :
      link.status === 'outside' ? 'Linked: your projects\u2019 repositories; an invitation to bold-lab-ai is on its way' :
      link.status === 'unchecked' ? 'Linked, but couldn’t check bold-lab-ai' :
      'Not invited to bold-lab-ai: ' + escapeHtml(link.error || 'GitHub refused.');
    box.innerHTML = accountHtml({
      name: (p && p.displayName) || login, handle: login,
      url: login ? 'https://github.com/' + encodeURIComponent(login) : '', note: status,
    }) + err +
      '<span class="gh-actions">' + (link.status === 'failed' || link.status === 'unchecked' ? '<button type="button" class="btn-box is-primary gh-retry"' + off + '>Try again</button>' : '') +
      '<button type="button" class="btn-box gh-unlink"' + off + '>Unlink GitHub</button></span>';
    // The login isn't known until GitHub says (only the numeric id is): ask, then redraw.
    if (!login && p && ghLogin[p.uid] === undefined) githubLogin(p.uid).then(function(l){ if (l) renderGithub(link); });
  }

  // Asks linkGithub for the link's state (inviting the account if need be).
  function loadGithub(){
    ghBusy = true;
    el('githubBody').innerHTML = '<span class="proj-msg">Checking GitHub&hellip;</span>';
    firebase.app().functions('europe-west2').httpsCallable('linkGithub')().then(function(res){
      ghBusy = false; renderGithub((res.data || {}).link || null);
    }).catch(function(err){
      console.error('[BOLD Lab] linkGithub failed', err);
      ghBusy = false;
      // The SDK may or may not prefix the code with "functions/".
      ghError = err && /failed-precondition$/.test(err.code || '') && err.message ? err.message : 'Couldn’t reach GitHub — try again.';
      // Still linked, if it is: only the check failed.
      var user = BOLD.getAuth() && BOLD.getAuth().currentUser;
      renderGithub(hasGithub(user) ? { status: 'unchecked' } : null);
    });
  }

  function showGithub(user){
    if (!user) { el('githubBody').innerHTML = ''; return; }
    if (hasGithub(user)) loadGithub(); else renderGithub(null);
  }

  /* ---------- Google ---------- */
  // Linking the Google account they use (BOLD.link) proves it's theirs; linkGoogle
  // (functions/index.js) then sends their projects' meeting invitations, slides and
  // notes to it instead of their Slack email.
  var gError = '', gBusy = false;
  var G_ERRORS = {
    'auth/credential-already-in-use': 'That Google account is already linked to another BOLD.OS account.',
    'auth/provider-already-linked': 'A Google account is already linked.',
    'auth/popup-closed-by-user': '',
    'auth/cancelled-popup-request': '',
  };
  function renderGoogle(link){
    accountsChanged();
    var box = el('googleBody');
    var off = gBusy ? ' disabled' : '';
    var err = gError ? '<span class="gh-error">' + escapeHtml(gError) + '</span>' : '';
    if (!link) {
      box.innerHTML = '<span class="gh-line">Not linked. Your projects\u2019 meeting invitations, slides and notes go to your Slack email.</span>' + err +
        '<span class="gh-actions"><button type="button" class="btn-box is-primary g-link"' + off + '>Link Google</button></span>';
      return;
    }
    var p = providerOf(me(), 'google.com');
    var choices = link.choices || [], to = link.inviteTo || [link.google];
    // Which of their addresses get them (#178): one at least, so the last ticked is greyed.
    // With one address (BOLD.OS, Slack and Google all the same), it's ticked and greyed, saying why.
    var only = choices.length < 2 ? 'Your only address: your BOLD.OS, Slack and Google accounts all use it' : '';
    var pick = '<fieldset class="g-invite-to"><legend>Meeting invitations, slides and notes go to</legend>' + (choices.length ? choices : [link.google]).map(function(a){
      var on = only || to.indexOf(a) >= 0, last = !only && on && to.length === 1;
      var why = only || (last ? 'At least one address gets them' : '');
      return '<label' + (why ? ' title="' + escapeHtml(why) + '"' : '') + '><input type="checkbox" class="g-to" value="' + escapeHtml(a) + '"' + (on ? ' checked' : '') + (gBusy || why ? ' disabled' : '') + '> ' + escapeHtml(a) + (a === link.google && !only ? ' (Google)' : '') + '</label>';
    }).join('') + (only ? '<span class="g-why">' + escapeHtml(only) + '.</span>' : '') + '</fieldset>';
    box.innerHTML = accountHtml({ name: (p && p.displayName) || link.google, handle: '', note: escapeHtml(link.google) + (link.setBy ? ' · linked for you by a PI or admin' : '') }) + pick + err +
      '<span class="gh-actions"><button type="button" class="btn-box g-unlink"' + off + '>Unlink Google</button></span>';
  }
  el('googleBody').addEventListener('change', function(e){
    if (!e.target.classList.contains('g-to')) return;
    var to = Array.prototype.slice.call(el('googleBody').querySelectorAll('.g-to:checked')).map(function(i){ return i.value; });
    gBusy = true; gError = '';
    el('googleBody').querySelectorAll('.g-to').forEach(function(i){ i.disabled = true; });
    firebase.app().functions('europe-west2').httpsCallable('linkGoogle')({ inviteTo: to }).then(function(res){
      gBusy = false; renderGoogle((res.data || {}).link || null);
    }).catch(function(err){
      console.error('[BOLD Lab] saving where invitations go failed', err);
      gBusy = false; gError = 'Couldn\u2019t save that \u2014 try again.'; loadGoogle();
    });
  });
  // Tells linkGoogle what's linked now (it moves their projects over if that changed).
  function loadGoogle(){
    gBusy = true;
    el('googleBody').innerHTML = '<span class="proj-msg">Checking Google&hellip;</span>';
    firebase.app().functions('europe-west2').httpsCallable('linkGoogle')().then(function(res){
      gBusy = false; renderGoogle((res.data || {}).link || null);
    }).catch(function(err){
      console.error('[BOLD Lab] linkGoogle failed', err);
      gBusy = false;
      gError = 'Couldn\u2019t check your Google account \u2014 reload to try again.';
      var p = providerOf(me(), 'google.com');
      renderGoogle(p ? { google: p.email || '' } : null);
    });
  }
  function showGoogle(user){
    if (!user) { el('googleBody').innerHTML = ''; return; }
    loadGoogle();
  }
  el('googleBody').addEventListener('click', function(e){
    var t = e.target.closest('button');
    var user = me();
    if (!t || t.disabled || !user) return;
    gError = '';
    if (t.classList.contains('g-link')) {
      gBusy = true; renderGoogle(null);
      // After a popup (localhost) the account is linked here; live, the page goes to Google and back.
      BOLD.link(new firebase.auth.GoogleAuthProvider()).then(loadGoogle).catch(function(err){
        if (err && err.code === 'auth/provider-already-linked') { loadGoogle(); return; }
        console.error('[BOLD Lab] linking Google failed', err);
        gBusy = false; gError = err && err.code in G_ERRORS ? G_ERRORS[err.code] : 'Couldn\u2019t link Google \u2014 try again.'; renderGoogle(null);
      });
    } else if (t.classList.contains('g-unlink')) {
      if (!window.confirm('Unlink your Google account? Your projects\u2019 invitations and files go back to your Slack email.')) return;
      t.disabled = true;
      // Linked for them by a PI or admin: there's no Google account on their sign-in to unlink, only the link.
      var gone = providerOf(user, 'google.com') ? user.unlink('google.com') : firebase.app().functions('europe-west2').httpsCallable('linkGoogle')({ unlink: true });
      gone.then(loadGoogle).catch(function(err){
        console.error('[BOLD Lab] unlinking Google failed', err);
        gError = 'Couldn\u2019t unlink Google \u2014 try again.'; loadGoogle();
      });
    }
  });

  // Profile settings: this browser’s picture style, applied to every portrait at once.
  function drawPhotoStyle(){
    var style = BOLD.getPhotoStyle();
    Array.prototype.forEach.call(el('photoStyle').querySelectorAll('input[name="photoStyle"]'), function(input){
      input.checked = input.value === style;
    });
  }
  el('photoStyle').addEventListener('change', function(e){
    if (e.target.name === 'photoStyle' && e.target.checked) BOLD.setPhotoStyle(e.target.value);
  });
  document.addEventListener('bold:photostyle', drawPhotoStyle);
  drawPhotoStyle();

  // Delete my profile (deleteMyProfile): always asks, saying what goes and what stays; then they're signed out.
  // PIs and admins see it greyed: another takes them off the role lists first.
  BOLD.onUser(function(user){
    var box = el('profileDelete'), btn = el('profileDeleteBtn');
    if (!box) return;
    box.hidden = !user;
    if (!user) return;
    BOLD.onAccess(function(a){
      var staff = !!(a && (a.isPI || a.isAdmin || a.fullWrite));
      btn.disabled = staff;
      btn.title = staff ? 'You’re a PI or admin: another one takes you off the role lists first.' : '';
    });
  });
  el('profileDeleteBtn').addEventListener('click', function(){
    var btn = el('profileDeleteBtn');
    BOLD.confirmAlways({ title: 'Delete your BOLD.OS profile?', go: 'Delete my profile', no: 'Keep it',
      warn: 'This can’t be undone. To come back, you join BOLD again.',
      effects: ['Delete your details, your group and your settings', 'Take you off your projects, with their meeting invitations, files and GitHub team',
        'Unlink your Google and GitHub accounts and revoke your agents’ tokens', 'Delete your sign-in, and sign you out',
        'Keep what you wrote with others (comments, cards, conversations), as on Slack'] }).then(function(ok){
      if (!ok) return;
      btn.disabled = true; btn.textContent = 'Deleting…';
      return firebase.app().functions('europe-west2').httpsCallable('deleteMyProfile', { timeout: 300000 })().then(function(){
        return BOLD.getAuth().signOut().catch(function(){});
      }).then(function(){ location.href = 'index.html'; });
    }).catch(function(err){
      console.error('[BOLD Lab] deleting the profile failed', err);
      btn.disabled = false; btn.textContent = 'Delete my profile';
      window.alert((err && err.message) || 'Couldn’t delete your profile — try again.');
    });
  });

  // Whether to confirm before actions that reach outside BOLD.OS (BOLD.confirmAction).
  BOLD.onUser(function(user){
    var box = el('confirmSetting'), input = el('confirmAsk');
    box.hidden = !user;
    if (!user) return;
    BOLD.getSkipConfirm().then(function(skip){ input.checked = !skip; });
  });
  el('confirmAsk').addEventListener('change', function(e){
    var input = e.target;
    BOLD.setSkipConfirm(!input.checked).catch(function(err){
      console.error('[BOLD Lab] saving the setting failed', err);
      input.checked = !input.checked;
    });
  });

  el('githubBody').addEventListener('click', function(e){
    var t = e.target.closest('button');
    var user = BOLD.getAuth() && BOLD.getAuth().currentUser;
    if (!t || t.disabled || !user) return;
    ghError = '';
    if (t.classList.contains('gh-link')) {
      BOLD.confirmAlways({ title: 'Link your GitHub account?', go: 'Link', effects: ['Invite it to the bold-lab-ai organisation on GitHub (GitHub emails you the invitation)'] })
        .then(function(ok){ if (ok) linkGithub(); });
      return;
    }
    rest(t);
  });
  function linkGithub(){
    ghBusy = true; renderGithub(null);
    // After a popup (localhost) the account is linked here; live, the page goes to GitHub and back.
    BOLD.link(new firebase.auth.GithubAuthProvider()).then(function(){ loadGithub(); }).catch(function(err){
      // Linked already (the page didn't know): just check it.
      if (err && err.code === 'auth/provider-already-linked') { loadGithub(); return; }
      console.error('[BOLD Lab] linking GitHub failed', err);
    ghBusy = false; ghError = ghMessage(err); renderGithub(null);
    });
  }
  function rest(t){
    var user = BOLD.getAuth() && BOLD.getAuth().currentUser;
    if (t.classList.contains('gh-retry')) {
      loadGithub();
    } else if (t.classList.contains('gh-unlink')) {
      if (!window.confirm('Unlink your GitHub account? You stay in bold-lab-ai on GitHub.')) return;
      t.disabled = true;
      user.unlink('github.com').then(loadGithub).catch(function(err){
        console.error('[BOLD Lab] unlinking GitHub failed', err);
        ghError = 'Couldn’t unlink GitHub — try again.'; loadGithub();
      });
    }
  }

  // Back from linking GitHub by redirect: say why it failed, if it did (other
  // round-trip errors are sign-in's, which bold.js reports).
  if (BOLD.redirectResult) BOLD.redirectResult.catch(function(err){
    var code = err && err.code;
    if (code !== 'auth/credential-already-in-use' && code !== 'auth/provider-already-linked') return;
    ghError = ghMessage(err);
    var user = BOLD.getAuth() && BOLD.getAuth().currentUser;
    if (user && !hasGithub(user)) renderGithub(null);
  });

  function renderProfile(user){
    showGithub(user);
    showGoogle(user);
    if (user) renderSlackAccount(null);
    showOwnLogin(user);
    if (!user) { cacheClear(); BOLD.slackFields = []; BOLD.photo.clear(photoId); photoId = ''; BOLD.photo.mount(el('profilePhoto'), '', ''); photoButtons(); return; }
    renderIdentity(user.displayName || '', user.email);
    photoId = ''; photoButtons();
    loadPhoto(user);

    if (!user.email) return;
    loadCached('getMyProfile', user.email, renderSlackFacts, function(){});
    // Drawn from the cache before signing in, without roles: loadCached draws it again, with them.
    loadCached('getMyProjects', user.email, renderProjects, function(){
      el('projMsg').textContent = 'Could not load projects.';
    });
  }

  function renderProject(p){
    var li = document.createElement('li');
    var a = document.createElement('a');
    a.className = 'proj-title';
    a.href = 'project.html#id=' + encodeURIComponent(p.cardId) + (p.boardId ? '&board=' + encodeURIComponent(p.boardId) : '');
    a.textContent = p.title;
    var meta = document.createElement('span');
    meta.className = 'proj-meta';
    // The venue, on a board (its stage in badges); your role and hours under it (fillRoles).
    meta.textContent = [p.boardId && p.boardLabel, p.role && p.role + ' reviewer'].filter(Boolean).join(' · ');
    li.appendChild(a); if (meta.textContent) li.appendChild(meta);
    if (p.badges && p.badges.length) {
      var row = document.createElement('div');
      row.className = 'proj-badges';
      p.badges.forEach(function(b){
        var span = document.createElement('span');
        span.className = 'badge badge-' + String(b.kind).replace(/[^a-z_-]/g, '');
        span.textContent = b.label;
        row.appendChild(span);
      });
      li.appendChild(row);
    }
    return li;
  }

  // The caller's projects (getMyProjects), each once, with their role and hours; then what they review.
  function renderProjects(data){
    var seen = {}, mine = [].concat(data.owner || [], data.author || [], data.member || []).filter(function(p){
      var fresh = !seen[p.cardId]; seen[p.cardId] = true; return fresh;
    }).sort(function(a, b){ return String(a.title).localeCompare(String(b.title)); });
    var reviewing = data.reviewer || [];
    [['projMine', mine], ['projReviewer', reviewing]].forEach(function(g){
      var ul = el(g[0]); ul.innerHTML = '';
      if (!g[1].length) ul.innerHTML = '<li><p class="proj-empty">None</p></li>';
      g[1].forEach(function(p){ ul.appendChild(renderProject(p)); });
    });
    el('cntReviewer').textContent = reviewing.length || '';
    el('reviewGroup').hidden = !reviewing.length;
    el('projMsg').hidden = true;
    el('projGroups').hidden = false;
    fillRoles(mine);
  }
  // Once signed in: a cached list is drawn before that.
  var rolesWanted = [];
  function fillRoles(mine){
    rolesWanted = mine;
    var user = BOLD.getAuth() && BOLD.getAuth().currentUser;
    if (!user || !user.email) return;
    var email = user.email.toLowerCase(), db = firebase.firestore(BOLD.getApp());
    db.collection('projectWorkspaces').where('members', 'array-contains', email).get().then(function(snap){
      if (rolesWanted !== mine) return;
      var pids = BoldProjectRoles.pids(snap.docs), items = el('projMine').children;
      BoldProjectRoles.fill(db, email, mine.map(function(p, i){
        var line = document.createElement('span');
        line.className = 'proj-meta'; line.textContent = 'Loading\u2026';
        items[i].insertBefore(line, items[i].children[1] || null);
        return { pid: pids[p.cardId] || p.cardId, el: line };
      }));
    }).catch(function(err){ console.error('[BOLD Lab] loading your project roles failed', err); });
  }
  // First paint from the last visit's sign-in hint (same one the masthead
  // uses) plus any cached sections — before Firebase has loaded or signed
  // in. Cache only, no network; renderProfile() above takes over once auth
  // resolves.
  try {
    var hint = BOLD.authHint();
    if (hint && hint.e) {
      renderIdentity(hint.n || '', hint.e);
      [['getMyProfile', renderSlackFacts], ['getMyProjects', renderProjects]].forEach(function(p){
        var hit = cacheGet(p[0] + ':' + hint.e.toLowerCase());
        if (hit) p[1](hit.d);
      });
    }
  } catch (e){}

  /* ---------- tabs ---------- */
  // Your details, Studies (PhD and Master students; pages/studies.js shows its tab),
  // Projects, Connections (connections.js, drawn the first time it's shown), Linked
  // accounts, Agents (pages/profile-api.js) and Settings (pages/profile-notify.js: notifications), one shown at a time; the #hash names it.
  var TABS = ['details', 'studies', 'projects', 'connections', 'linked-accounts', 'agents', 'settings'];
  var connectionsFor = '', connectionsUser = null;
  function drawConnections(){
    // connections.js loads after this script.
    if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', drawConnections); return; }
    var u = connectionsUser;
    if (!u || !u.email || !window.BoldConnections || connectionsFor === u.email || BOLD.myGroup() === null) return;
    connectionsFor = u.email;
    // Connections are the People area's (interactions): below its level, say so rather than fail.
    if (!BOLD.isFullWrite() && !BOLD.can('people', 'view')) {
      el('connectionsBody').innerHTML = '<p class="proj-msg">Connections are ' + BOLD.escapeHtml(BOLD.cannotReason('people', 'view').replace(/^For /, 'for ')) + '</p>';
      return;
    }
    BoldConnections.mountPerson(el('connectionsBody'), u.email, u.email);
  }
  BOLD.onAccess(function(){ drawConnections(); });
  function showTab(){
    var want = String(location.hash || '').replace(/^#/, '');
    if (TABS.indexOf(want) === -1) want = TABS[0];
    TABS.forEach(function(id){ el(id).hidden = id !== want; });
    if (want === 'connections') drawConnections();
    Array.prototype.forEach.call(document.querySelectorAll('#profileTabs .guide-tab'), function(a){
      var on = a.getAttribute('href') === '#' + want;
      a.classList.toggle('is-current', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  }
  window.addEventListener('hashchange', showTab);
  showTab();

  // Last, so everything above is defined if the user is already known.
  BOLD.onUser(renderProfile);
  BOLD.onUser(function(u){ connectionsUser = u; if (!el('connections').hidden) drawConnections(); });
})();
