// Notifications, in your profile's settings (profile.html#settings): what you hear about, kind by kind, on BOLD.OS
// (your Inbox, its count, and the computers you turned desktop notifications on) and on Slack, each a tick;
// how Slack tells you; and your computers. The kinds, and what's on unless you change it (what needs you to
// act), are functions/notify-kinds.js's (in the page: #notifyKinds), so the page and the server agree.
// notifyPrefs/{your email} { slack, on: { os, slack }, off, at }, yours alone (firestore.rules;
// functions/index.js noteFor, slackWayFor).
(function(){
  var body = document.getElementById('notifySettings');
  if (!body || !BOLD.getAuth()) return;
  var esc = BOLD.escapeHtml, me = '', isPi = false;
  var db = function(){ return firebase.firestore(BOLD.getApp()); };
  var call = function(name, data){ return firebase.app().functions('europe-west2').httpsCallable(name)(data || {}); };
  function when(t){ return t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }

  // ---------- Desktop notifications (Web Push) ----------
  // Turned on per browser: the browser asks permission, Firebase Cloud Messaging gives it a token
  // (through firebase-messaging-sw.js, the site's service worker), and pushDevices keeps it for you;
  // every notification then shows on this computer too, even with BOLD.OS closed. Your devices are
  // listed, each can be removed. Not offered without the key (Site settings › Notifications) or in a
  // browser without push.
  var push = { devices: null, busy: false, msg: '', mine: '', key: '' };
  // The key, from Settings › Notifications (settings/webPush), or site.js's if it has one.
  function pushKey(){ return push.key || window.BOLD_WEB_PUSH_KEY || ''; }
  try { push.mine = localStorage.getItem('boldPushToken') || ''; } catch (e){}
  function pushSupported(){ return !!(pushKey() && 'Notification' in window && 'serviceWorker' in navigator && window.PushManager); }
  // The messaging SDK, loaded only for this, and always with the site's own service worker
  // (firebase-messaging-sw.js beside this page, under /bold-os/). Loaded with the page, it would
  // look for one at the domain's root on every server call once notifications are allowed, fail,
  // and take the call down with it (2026-11-05: To do and Waiting didn't load).
  var messagingReady = null;
  function messagingReg(){
    if (messagingReady) return messagingReady;
    messagingReady = new Promise(function(ok, no){
      if (firebase.messaging) return ok();
      var app = document.querySelector('script[src*="firebase-app-compat.js"]');
      var x = document.createElement('script');
      x.src = app ? app.src.replace('firebase-app-compat.js', 'firebase-messaging-compat.js') : '';
      x.onload = function(){ ok(); }; x.onerror = function(){ no(new Error('The messaging SDK didn’t load.')); };
      document.head.appendChild(x);
    }).then(function(){ return navigator.serviceWorker.register('firebase-messaging-sw.js'); });
    messagingReady.catch(function(){ messagingReady = null; });
    return messagingReady;
  }
  // This browser's token, if notifications are allowed here ('' otherwise; never asks).
  function currentToken(){
    if (!pushSupported() || Notification.permission !== 'granted') return Promise.resolve('');
    return messagingReg().then(function(reg){ return firebase.messaging().getToken({ vapidKey: pushKey(), serviceWorkerRegistration: reg }); })
      .catch(function(err){ console.error('[BOLD Notifications] reading this browser’s token failed', err); return ''; });
  }
  function deviceLabel(){
    var ua = navigator.userAgent, b = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'A browser';
    var os = /Mac OS X/.test(ua) ? (/iPhone|iPad/.test(ua) ? 'iOS' : 'Mac') : /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : '';
    return b + (os ? ' on ' + os : '');
  }
  function pushHtml(){
    if (!pushKey()) return '';
    var head = '<div class="nt-push"><span class="nt-push-label">Desktop notifications</span> ';
    if (!pushSupported()) return head + '<span class="detail-muted">This browser can’t show them.</span></div>';
    var on = push.mine && (push.devices || []).some(function(d){ return d.current; });
    var denied = Notification.permission === 'denied';
    var ctl = denied ? '<span class="detail-muted">Blocked in this browser’s settings for this site.</span>'
      : on ? '<span>On in this browser.</span> <button type="button" class="btn-text nt-push-off"' + (push.busy ? ' disabled' : '') + '>Turn off</button>'
      : '<button type="button" class="btn-text nt-push-on"' + (push.busy ? ' disabled' : '') + '>Turn on in this browser</button>';
    var list = (push.devices || []).filter(function(d){ return !d.current; });
    return head + ctl + (push.msg ? ' <span class="detail-muted">' + esc(push.msg) + '</span>' : '') +
      (list.length ? '<ul class="nt-devices">' + list.map(function(d){
        return '<li>' + esc(d.label || 'A device') + ' <span class="detail-muted">· since ' + esc(when(d.at)) + '</span> <button type="button" class="btn-text nt-push-rm" data-id="' + esc(d.id) + '">Remove</button></li>';
      }).join('') + '</ul>' : '') + '</div>';
  }
  // ---------- What you hear about ----------
  var SLACK_WAYS = [['pings', 'A ping when there’s something new, at most every 30 minutes'], ['all', 'Every message'], ['off', 'Nothing']];
  var SECTIONS = []; try { SECTIONS = JSON.parse((document.getElementById('notifyKinds') || {}).textContent || '[]') || []; } catch (e){}
  function blank(){ return { slack: '', on: { os: {}, slack: {} }, off: [], loaded: false, failed: false, busy: false, msg: '' }; }
  var prefs = blank();
  // Whether a kind is on in `where` ('os' | 'slack'): your choice, or the default (functions/notify-kinds.js isOn).
  function isOn(sec, k, where){
    var mine = prefs.on[where][k.id];
    if (typeof mine === 'boolean') return mine;
    if (where === 'slack' && prefs.off.indexOf(k.was || k.id) >= 0) return false;
    return !!(sec.act || k.on);
  }
  function tick(sec, k, where){
    if (where === 'slack' && k.osOnly) return '<td class="nt-tick"></td>';
    var off = where === 'slack' && prefs.slack === 'off';
    return '<td class="nt-tick"><input type="checkbox" class="nt-on" data-where="' + where + '" data-kind="' + esc(k.id) + '"' + (isOn(sec, k, where) && !off ? ' checked' : '') +
      (prefs.busy || off ? ' disabled' : '') + (off ? ' title="Slack is set to Nothing"' : '') + ' aria-label="' + esc(k.label + (where === 'os' ? ', on BOLD.OS' : ', on Slack')) + '"></td>';
  }
  function html(){
    if (prefs.failed) return '<p class="proj-msg">Couldn’t load your notification settings — try reloading the page.</p>';
    if (!prefs.loaded) return '<p class="proj-msg">Loading&hellip;</p>';
    var way = prefs.slack || 'pings';
    var changed = prefs.off.length || Object.keys(prefs.on.os).length || Object.keys(prefs.on.slack).length;
    var rows = SECTIONS.filter(function(sec){ return !sec.pi || isPi; }).map(function(sec){
      return '<tbody><tr><th colspan="3" scope="rowgroup" class="nt-sec">' + esc(sec.section) + '</th></tr>' + sec.items.map(function(k){
        return '<tr><th scope="row" class="nt-what">' + esc(k.label) + '</th>' + tick(sec, k, 'os') + tick(sec, k, 'slack') + '</tr>';
      }).join('') + '</tbody>';
    }).join('');
    return '<div class="nt-set"><h2 class="nt-h">Notify me about</h2>' +
        '<p class="detail-muted">By default, only what needs you. Your <a href="notifications.html#todo">To do</a> always has everything waiting on you.</p>' +
        '<table class="nt-table"><thead><tr><td></td><th scope="col">BOLD.OS</th><th scope="col">Slack</th></tr></thead>' + rows + '</table>' +
        '<button type="button" class="btn-text nt-reset"' + (changed && !prefs.busy ? '' : ' disabled') + (changed ? '' : ' title="These are the defaults"') + '>Back to the defaults</button></div>' +
      '<div class="nt-set"><h2 class="nt-h">On Slack, send me</h2>' +
        '<select class="nt-slack-way" aria-label="Slack messages"' + (prefs.busy ? ' disabled' : '') + '>' + SLACK_WAYS.map(function(w){
          return '<option value="' + w[0] + '"' + (w[0] === way ? ' selected' : '') + '>' + esc(w[1]) + (w[0] === 'pings' ? ' (the default)' : '') + '</option>';
        }).join('') + '</select></div>' +
      (pushKey() ? '<div class="nt-set"><h2 class="nt-h">On my computers</h2><p class="detail-muted">What’s ticked under BOLD.OS, even with it closed.</p>' + pushHtml() + '</div>' : '') +
      (prefs.msg ? '<p class="nt-saved" role="status">' + esc(prefs.msg) + '</p>' : '');
  }
  // Redrawn whole: whatever had the focus gets it back.
  function draw(){
    var f = body.contains(document.activeElement) ? document.activeElement : null, sel = '';
    if (f && f.classList.contains('nt-on')) sel = '.nt-on[data-kind="' + f.getAttribute('data-kind') + '"][data-where="' + f.getAttribute('data-where') + '"]';
    else if (f && f.classList.contains('nt-slack-way')) sel = '.nt-slack-way';
    if (sel) focusOn = sel;
    body.innerHTML = html();
    var x = focusOn && body.querySelector(focusOn);
    if (x && !x.disabled) { x.focus(); focusOn = ''; }
  }
  var focusOn = '';
  function loadPrefs(){
    var who = me;
    db().collection('notifyPrefs').doc(who).get().then(function(d){
      if (who !== me) return;
      var x = d.exists ? d.data() : {}, on = x.on || {};
      prefs.slack = x.slack || ''; prefs.off = Array.isArray(x.off) ? x.off : [];
      prefs.on = { os: Object.assign({}, on.os), slack: Object.assign({}, on.slack) };
      prefs.loaded = true; draw();
    }).catch(function(err){ if (who !== me) return; console.error('[BOLD Profile] loading your notification settings failed', err); prefs.failed = true; draw(); });
  }
  function savePrefs(patch){
    var was = { slack: prefs.slack, on: prefs.on, off: prefs.off };
    Object.assign(prefs, patch, { busy: true, msg: '' }); draw();
    var data = { on: prefs.on, off: prefs.off, at: Date.now() };
    if (prefs.slack) data.slack = prefs.slack;
    db().collection('notifyPrefs').doc(me).set(data).then(function(){ prefs.busy = false; prefs.msg = 'Saved.'; draw(); })
      .catch(function(err){ console.error('[BOLD Profile] saving your notification settings failed', err); Object.assign(prefs, was, { busy: false, msg: 'Couldn’t save it — try again.' }); draw(); });
  }
  function loadDevices(){
    if (!pushKey()) return;
    currentToken().then(function(t){ if (t) push.mine = t; return call('pushDevices', { action: 'list', token: push.mine }); })
      .then(function(r){ push.devices = (r.data || {}).devices || []; draw(); })
      .catch(function(err){ console.error('[BOLD Notifications] loading your devices failed', err); });
  }
  function pushOn(){
    push.busy = true; push.msg = ''; draw();
    Notification.requestPermission().then(function(p){
      if (p !== 'granted') throw { quiet: true, msg: p === 'denied' ? 'Blocked: allow notifications for this site in the browser’s settings.' : '' };
      return messagingReg();
    }).then(function(reg){
      return firebase.messaging().getToken({ vapidKey: pushKey(), serviceWorkerRegistration: reg });
    }).then(function(token){
      if (!token) throw { msg: 'The browser gave no token — try again.' };
      push.mine = token;
      try { localStorage.setItem('boldPushToken', token); } catch (e){}
      return call('pushDevices', { action: 'add', token: token, label: deviceLabel() });
    }).then(function(r){ push.busy = false; push.devices = (r.data || {}).devices || []; push.msg = ''; draw(); })
      .catch(function(err){
        if (!err || !err.quiet) console.error('[BOLD Notifications] turning on desktop notifications failed', err);
        push.busy = false; push.msg = (err && err.msg) || (err && err.quiet ? '' : 'Couldn’t turn them on — try again.'); draw();
      });
  }
  function pushOff(id){
    push.busy = true; draw();
    var mine = !id;
    (mine && pushSupported() ? messagingReg().then(function(){ return firebase.messaging().deleteToken(); }).catch(function(){}) : Promise.resolve()).then(function(){
      return call('pushDevices', { action: 'remove', token: mine ? push.mine : '', id: id || '' });
    }).then(function(r){
      if (mine) { push.mine = ''; try { localStorage.removeItem('boldPushToken'); } catch (e){} }
      push.busy = false; push.devices = (r.data || {}).devices || []; draw();
    }).catch(function(err){ console.error('[BOLD Notifications] removing a device failed', err); push.busy = false; push.msg = 'Couldn’t — try again.'; draw(); });
  }


  body.addEventListener('change', function(e){
    var t = e.target;
    if (t.classList.contains('nt-slack-way')) { savePrefs({ slack: t.value }); return; }
    if (!t.classList.contains('nt-on')) return;
    var on = { os: Object.assign({}, prefs.on.os), slack: Object.assign({}, prefs.on.slack) };
    on[t.getAttribute('data-where')][t.getAttribute('data-kind')] = t.checked;
    savePrefs({ on: on });
  });
  body.addEventListener('click', function(e){
    if (e.target.closest('.nt-reset')) { savePrefs({ on: { os: {}, slack: {} }, off: [] }); return; }
    if (e.target.closest('.nt-push-on')) { pushOn(); return; }
    if (e.target.closest('.nt-push-off')) { pushOff(''); return; }
    var rm = e.target.closest('.nt-push-rm');
    if (rm) pushOff(rm.getAttribute('data-id'));
  });
  BOLD.onAccess(function(a){ var pi = !!(a && a.fullWrite); if (pi !== isPi) { isPi = pi; draw(); } });
  BOLD.onUser(function(user){
    var was = me;
    me = user ? String(user.email || '').toLowerCase() : '';
    if (!me || me === was) return;   // the same account again keeps a choice being saved
    prefs = blank(); draw(); loadPrefs();
    db().collection('settings').doc('webPush').get().then(function(x){ push.key = (x.exists && x.data().publicKey) || ''; draw(); loadDevices(); })
      .catch(function(){ loadDevices(); });
  });
})();
