// coding-agents.html: requests for a coding agent subscription on the lab's budget (2026-12-02).
// One a person (agentRequests/{their email}, written here under the rules): whether they already have an
// account BOLD sponsors, the university email the account is under, the model provider, and the subscription's price. Whoever sees the Service desk reads them all;
// each person changes or withdraws their own, and a PI or admin can remove one. Nobody is told: it's a list
// to see who wants what, before anything is bought. coding-agents.html#ask (the + menu) opens the form.
(function(){
  var esc = BOLD.escapeHtml, R = window.BoldAgentRequest;
  var main = document.getElementById('agentRequests');
  if (!main || !BOLD.getAuth()) return;
  var db;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return; }
  var me = null, list = null, editing = false, busy = false, unsub = null, wantForm = false, failed = false;

  function when(t){ return t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  function mine(q){ return !!(me && q.by && q.by.email === me.email); }
  function own(){ return (list || []).filter(mine)[0] || null; }

  function formHtml(q){
    var has = q ? q.sponsored : undefined;
    var choice = function(v, label){ return '<label class="jn-check"><input type="radio" name="arSponsored" value="' + v + '"' + (has === (v === 'yes') ? ' checked' : '') + '> ' + label + '</label>'; };
    return '<div class="event-form lt-form">' +
      '<div class="ar-sponsored" role="radiogroup" aria-labelledby="arSponsoredQ"><span class="ar-q" id="arSponsoredQ">Do you already have a coding agent account sponsored by BOLD?</span>' +
        choice('yes', 'Yes') + choice('no', 'No') + '</div>' +
      '<label>University email for the account<input type="email" class="ar-email no-emoji" maxlength="' + R.MAX.accountEmail + '" spellcheck="false" autocomplete="email" value="' + esc(q ? q.accountEmail : '') + '"></label>' +
      '<label>Model provider<input type="text" class="ar-provider" maxlength="' + R.MAX.provider + '" value="' + esc(q ? q.provider : '') + '" placeholder="e.g. Anthropic, OpenAI, Google"></label>' +
      '<label>Price of the subscription<input type="text" class="ar-price" maxlength="' + R.MAX.price + '" value="' + esc(q ? q.price : '') + '" placeholder="e.g. $100 a month"></label>' +
      '<p class="edit-hint">Everyone who sees the Service desk sees your request. Nobody is sent a message.</p>' +
      '<p class="ev-error" hidden></p><div class="event-form-actions">' +
        '<button type="button" class="ev-save ar-save">' + (q ? 'Save' : 'Add your request') + '</button>' +
        '<button type="button" class="ar-cancel">Cancel</button></div></div>';
  }
  function itemHtml(q){
    var off = busy ? ' disabled' : '', can = BOLD.can('service-desk', 'edit');
    var controls = mine(q)
      ? '<button type="button" class="btn-text ar-edit"' + off + '>Edit</button><button type="button" class="btn-text danger ar-remove" data-id="' + esc(q.id) + '"' + off + '>Withdraw</button>'
      : BOLD.isFullWrite() && can ? '<button type="button" class="btn-text danger ar-remove" data-id="' + esc(q.id) + '"' + off + '>Remove</button>' : '';
    return '<li class="lt-item" id="r-' + esc(q.id) + '">' +
      '<span class="lt-title">' + esc((q.by && q.by.name) || q.id) + '</span>' +
      '<span class="lt-text">' + esc(q.provider) + ' · ' + esc(q.price) + '</span>' +
      '<span class="lt-meta">' + (q.sponsored === true ? 'Already sponsored by BOLD · ' : '') + esc(q.accountEmail) + ' · asked ' + when(q.at) + (q.updatedAt && when(q.updatedAt) !== when(q.at) ? ' · changed ' + when(q.updatedAt) : '') +
        (mine(q) ? ' <span class="lt-status">Yours</span>' : '') + '</span>' +
      (mine(q) && editing ? formHtml(q) : controls ? '<div class="event-controls">' + controls + '</div>' : '') + '</li>';
  }

  function render(){
    if (!me) return;
    if (failed) { main.innerHTML = '<p class="proj-msg">Couldn’t load the requests. Reload the page to try again.</p>'; return; }
    if (list === null) { main.innerHTML = '<p class="proj-msg">Loading&hellip;</p>'; return; }
    // coding-agents.html#ask (the masthead's + menu) opens the form: a new request, or theirs to change.
    if (BOLD.takeLinkAction('ask')) wantForm = true;
    if (wantForm && BOLD.can('service-desk', 'edit')) { wantForm = false; editing = true; }
    if (editing && main.querySelector('.lt-form')) return; // don't redraw over a form being filled in
    var q = own(), shown = R.sorted(list, me.email), tally = R.byProvider(list), sponsored = R.sponsoredCount(list);
    // Above the list: how many BOLD already sponsors, then how many asked for each provider (once there are two).
    var counts = (sponsored ? [sponsored + ' already sponsored by BOLD'] : [])
      .concat(tally.length > 1 ? tally.map(function(t){ return esc(t.provider) + ' ' + t.n; }) : []);
    var can = BOLD.can('service-desk', 'edit'), why = can ? '' : BOLD.cannotReason('service-desk', 'edit');
    main.innerHTML =
      '<section class="block"><div class="block-head"><h2>Requests<span class="proj-count">' + list.length + '</span></h2></div>' +
        (counts.length ? '<p class="proj-meta">' + counts.join(' · ') + '</p>' : '') +
        (shown.length ? '<ul class="lt-list">' + shown.map(itemHtml).join('') + '</ul>' : '<p class="proj-msg">No requests yet.</p>') +
        (q ? '' : '<div class="lt-new">' + (editing ? formHtml(null)
          : '<button type="button" class="event-add ar-add"' + (can ? '' : ' disabled title="' + esc(why) + '"') + '>+ Request coding agent access</button>') + '</div>') +
      '</section>';
    var first = editing && main.querySelector('.lt-form input');
    if (first) { first.focus(); var f = main.querySelector('.lt-form'); if (f.scrollIntoView) f.scrollIntoView({ block: 'nearest' }); }
  }

  function fail(text, field){
    var f = main.querySelector('.lt-form'), err = f && f.querySelector('.ev-error');
    if (!err) return;
    err.textContent = text; err.hidden = false;
    var box = field && f.querySelector({ sponsored: 'input[name=arSponsored]', accountEmail: '.ar-email', provider: '.ar-provider', price: '.ar-price' }[field]);
    if (box) box.focus();
  }
  function save(btn){
    if (btn.disabled) return; // saving already (Enter again)
    var f = btn.closest('.lt-form'), v = function(c){ return f.querySelector(c).value; };
    var picked = f.querySelector('input[name=arSponsored]:checked');
    var n = R.normalize({ sponsored: picked ? picked.value === 'yes' : undefined, accountEmail: v('.ar-email'), provider: v('.ar-provider'), price: v('.ar-price') });
    if (n.error) { fail(n.error, n.field); return; }
    var q = own(), now = Date.now();
    btn.disabled = true;
    // One a person, under their email: a second save changes it (its `at`, when they first asked, stays).
    db.collection('agentRequests').doc(me.email).set(Object.assign({ by: { email: me.email, name: me.name }, at: q ? q.at : now, updatedAt: now }, n.value))
      .then(function(){ editing = false; render(); })
      .catch(function(e){ console.error('[BOLD Lab] saving the coding agent request failed', e); btn.disabled = false; fail('Couldn’t save — try again.'); });
  }
  function remove(id){
    var q = (list || []).filter(function(x){ return x.id === id; })[0];
    if (!q) return;
    var name = (q.by && q.by.name) || id;
    if (!window.confirm(mine(q) ? 'Withdraw your request?' : 'Remove ' + name + '’s request? They aren’t told.')) return;
    busy = true; render();
    db.collection('agentRequests').doc(id).delete()
      .catch(function(e){ console.error('[BOLD Lab] removing the coding agent request failed', e); window.alert('Couldn’t remove it — try again.'); })
      .then(function(){ busy = false; render(); });
  }

  var clearError = function(e){
    var f = e.target.closest('.lt-form'), err = f && f.querySelector('.ev-error');
    if (err) err.hidden = true;
  };
  main.addEventListener('input', clearError);
  main.addEventListener('change', clearError);
  main.addEventListener('keydown', function(e){
    if (e.key === 'Enter' && e.target.closest('.lt-form') && e.target.tagName === 'INPUT' && e.target.type !== 'radio') { e.preventDefault(); save(main.querySelector('.ar-save')); }
  });
  main.addEventListener('click', function(e){
    var t = e.target.closest('button');
    if (!t || t.disabled) return;
    if (t.classList.contains('ar-cancel')) { editing = false; render(); return; }
    if (t.classList.contains('ar-save')) { save(t); return; }
    if (editing) return;
    if (t.classList.contains('ar-add') || t.classList.contains('ar-edit')) { editing = true; render(); return; }
    if (t.classList.contains('ar-remove')) remove(t.getAttribute('data-id'));
  });

  // The + menu's link, chosen while already on the page.
  window.addEventListener('hashchange', render);
  // Who may add one, and a PI's or admin's Remove, once their access is read.
  BOLD.onAccess(function(){ if (!editing) render(); else if (wantForm) render(); });
  BOLD.onUser(function(user){
    if (unsub) { unsub(); unsub = null; }
    me = user ? { email: (user.email || '').toLowerCase(), name: user.displayName || user.email || '' } : null;
    list = null; editing = false; failed = false;
    if (!user) return;
    render();
    unsub = db.collection('agentRequests').onSnapshot(function(snap){
      list = snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); });
      render();
    }, function(err){ console.error('[BOLD Lab] loading the coding agent requests failed', err); failed = true; render(); });
  });
})();
