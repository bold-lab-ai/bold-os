// Who owns the page you're on, in the line at its top right (monitor.js): Owned by Ana and Bo, and Claim ownership for
// whoever isn't one of them (page-owners.js: functions/page-owners.js says whose a page is). The names open a box for a
// question about the page: to Jude, or to all its owners on Slack. Not on a page that
// shows another thing with people of its own (an event, someone's profile): whoever owns that kind of page isn't whose
// thing it is. A project and a problem are their submitter's, unless someone was set. All of them are on owners.html.
(function(){
  var O = window.BoldOwners, T = window.BoldThings, esc = BOLD.escapeHtml, owners = null, stop = null, panel = null, asking = false, me = '', changed = function(){};
  if (!O || !T) return;
  function here(){
    var sh = document.getElementById('shell');
    var t = BOLD.monitor ? BOLD.monitor.thing() : T.pageThing(location.pathname, location.search, location.hash);
    return O.pageAt(location.pathname, T.parse(t), (sh && sh.getAttribute('data-area')) || '');
  }
  // Who owns it: a project or a problem nobody was set on is its submitter's (the submitters function), undefined until known.
  var submitters = {};
  function ownedBy(at){
    if (!O.isThing(at.key) || O.own(owners, at.key).length) return O.ownersOf(owners, at.key, at.area);
    if (!(at.key in submitters)) {
      submitters[at.key] = undefined;
      firebase.app().functions('europe-west2').httpsCallable('submitters')({ key: at.key }).then(function(r){ submitters[at.key] = r.data.owners; changed(); },
        function(err){ console.warn('[BOLD Page owner] who submitted it isn’t known', err && err.code); });
    }
    if (!submitters[at.key]) return undefined;
    var by = {}; by[at.key] = submitters[at.key];
    return O.ownersOf(Object.assign({}, owners, by), at.key, at.area);
  }
  function word(id, inner, tip){ return '<span class="mn-word">' + inner.replace('>', ' aria-describedby="' + id + '">') + '<span class="mn-tip" role="tooltip" id="' + id + '">' + esc(tip) + '</span></span>'; }
  // Why they can't claim it, as the server has it (branches.js cannotDecide): an owner reviews the changes to it.
  function cannot(key){
    if (BOLD.isFullWrite()) return '';
    if (key === 'handbook/boldiquette') return 'Only PIs and admins can own the BOLDiquette: they review changes to it.';
    return ['internal', 'staff', 'exec'].indexOf(BOLD.myGroup()) < 0 ? 'Only BOLD-internal members, PIs and admins can own a page: they review changes to it.' : '';
  }
  function nameOf(p){ return p.name || 'someone'; }
  function isMe(p){ return p.slackId === me; }
  function first(p){ return nameOf(p).split(' ')[0]; }
  // The line's words, each in an .mn-word; none until the owners are known, or where there's nothing to say.
  function words(){
    var at = owners && here();
    if (!at) return [];
    var o = ownedBy(at), thing = O.isThing(at.key);
    if (o === undefined) return [];
    var own = o && o.key === at.key, n = o ? o.owners.length : 0, out = [];
    var text = !o ? 'No owner' : 'Owned by ' + (n < 3 ? O.names(o.owners.map(nameOf)) : nameOf(o.owners[0]) + ' and ' + (n - 1) + ' others');
    var from = !o || own ? '' : ' It has no owner of its own, so it’s with whoever owns ' + (o.key === O.SITE ? 'BOLD.OS.' : 'the ' + BOLD.areaName(at.area) + ' pages.');
    out.push(word('mnTipOwner', '<button type="button" class="mn-open mn-owner" aria-haspopup="dialog" aria-expanded="' + !!panel + '">' + esc(text) + '</button>',
      o ? (thing ? 'Whoever submitted it, unless someone else was given it. Click to ask about it.' : 'Responsible for this page, and asked to review every change to it. Click to ask about it.') + from : 'Nobody is responsible for this page yet. Click to ask about it.'));
    // A project or a problem is claimed only while nobody owns it: whoever does adds others.
    if (!(o && (o.owners.some(isMe) || (thing && own)))) {
      var off = cannot(at.key);
      out.push(word('mnTipClaim', '<button type="button" class="mn-open mn-claim" aria-label="Claim ownership"' + (off ? ' aria-disabled="true"' : '') + '>Claim<span class="mn-long"> ownership</span></button>',
        off || (own ? 'Own this page too, and review every change to it.' : 'Become responsible for this page, and review every change to it.')));
    }
    return out;
  }
  function titleHere(at){ return at.key === 'page:index.html' ? 'Home' : document.title.replace(/ \| BOLD Lab$/, ''); }
  // A question about the page: asked to Jude, or sent to all its owners on Slack (the pageQuestion function).
  function close(){ if (!panel) return; panel.remove(); panel = null; changed(); }
  function openPanel(box){
    var at = here(), o = at && ownedBy(at);
    if (!at) return;
    var all = o ? o.owners : [], others = all.filter(function(p){ return !isMe(p); }), off = BOLD.can('conversations', 'view') ? '' : BOLD.cannotReason('conversations', 'view');
    var links = all.map(function(p){ return isMe(p) ? (all.length > 1 ? 'you' : 'You') : '<a href="person.html?id=' + encodeURIComponent(p.slackId) + '">' + esc(nameOf(p)) + '</a>'; });
    var whom = others.length > 2 ? 'all ' + others.length + ' owners' : O.names(others.map(first));
    panel = document.createElement('form');
    panel.className = 'mn-list mn-ask'; panel.noValidate = true;
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'I have a question');
    panel.innerHTML = '<div class="mn-title">I have a question</div><p class="mn-note">' + (!o ? 'Nobody owns it yet, but Jude may know.' : O.names(links) + (all.length > 1 || !others.length ? ' own it.' : ' owns it.') + (others.length ? ' Jude may know already.' : '')) + '</p>' +
      '<textarea class="no-tags" rows="3" maxlength="2000" aria-label="Your question" placeholder="Your question…"></textarea><p class="ev-error" role="alert" hidden></p>' +
      '<div class="mn-ask-go"><button type="submit" class="btn-box is-primary"' + (off ? ' disabled title="' + esc(off) + '"' : '') + '>Ask Jude</button>' +
      (others.length ? '<button type="button" class="btn-box mn-slack">Message ' + esc(whom) + ' on Slack</button>' : '') + '</div>';
    box.appendChild(panel);
    changed();
    var mine = panel, text = panel.querySelector('textarea'), title = titleHere(at), url = location.href;
    text.focus();
    text.addEventListener('keydown', function(e){ if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); panel.requestSubmit(); } });
    panel.addEventListener('submit', function(e){
      e.preventDefault();
      var q = text.value.trim();
      if (!q || off) { text.focus(); return; }
      // Asked on their chat page (pages/jude.js handed).
      try { sessionStorage.setItem('boldAskJude', JSON.stringify({ at: Date.now(), text: q + '\n\nAbout the page [' + title.replace(/[\[\]]/g, '') + '](' + url + ')' })); } catch (err){}
      location.href = 'jude.html';
    });
    if (others.length) panel.querySelector('.mn-slack').addEventListener('click', function(){
      var q = text.value.trim(), go = this, error = mine.querySelector('.ev-error');
      if (!q) { text.focus(); return; }
      asking = true;
      BOLD.confirmAction({ title: 'Send your question?', go: 'Send', effects: ['Send ' + O.names(others.map(nameOf)) + ' your question on Slack, from BOLD.OS, with your name to reply to'] }).then(function(ok){
        asking = false;
        if (!ok) return;
        go.disabled = true; error.hidden = true;
        return firebase.app().functions('europe-west2').httpsCallable('pageQuestion')({ key: at.key, area: at.area, title: title, page: location.pathname.split('/').pop() + location.search + location.hash, text: q }).then(function(r){
          mine.innerHTML = '<div class="mn-title">Sent</div><p class="mn-note" role="status">' + esc(O.names(r.data.names)) + (r.data.names.length > 1 ? ' have' : ' has') + ' your question, and can reply to you on Slack.</p>';
        });
      }).catch(function(err){ asking = false; go.disabled = false; error.textContent = (err && err.message) || 'Couldn’t send it — try again.'; error.hidden = false; });
    });
  }
  function claim(){
    var at = here(), o = at && ownedBy(at);
    if (!at || cannot(at.key)) return;
    var title = titleHere(at);
    BOLD.confirmAction({ title: 'Become ' + (o && o.key === at.key ? 'an' : 'the') + ' owner of “' + title + '”?', go: 'Claim ownership', effects: (O.isThing(at.key) ? ['Send you the questions people ask about it'] : ['Ask you to review the proposed changes to it that are open, and every one from now on',
      'Ask you to review each new pull request that changes it, on GitHub']).concat(o ? ['Notify ' + O.names(o.owners.map(nameOf)) + (o.key === at.key ? (o.owners.length > 1 ? ', who already own it' : ', who already owns it') : ', who had it until now')] : []) }).then(function(ok){
      if (!ok) return;
      firebase.app().functions('europe-west2').httpsCallable('pageOwner')({ key: at.key, area: at.area, claim: true, title: '“' + title + '”' }).catch(function(err){
        return BOLD.confirmAction({ always: true, title: 'You couldn’t claim it', warn: (err && err.message) || 'Try again.', go: 'OK', no: 'Close' });
      });
    });
  }
  document.addEventListener('click', function(e){
    var t = e.target, owner = t.closest && t.closest('.mn-owner');
    if (owner) { var box = owner.closest('.mn-line'); if (panel) close(); else openPanel(box); return; }
    if (panel && !panel.contains(t) && !(t.closest && t.closest('.confirm-dialog'))) close();   // not the popup asking about it
    if (t.closest && t.closest('.mn-claim')) claim();
  });
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && panel && !asking) { close(); var b = document.querySelector('.mn-owner'); if (b) b.focus(); } });
  BOLD.pageOwner = { words: words, onChange: function(fn){ changed = fn; } };
  BOLD.onUser(function(user){
    if (stop) { stop(); stop = null; }
    owners = null; me = ''; submitters = {};
    if (!user || !firebase.firestore) { changed(); return; }
    (user.providerData || []).forEach(function(p){ if (p && p.providerId === 'oidc.slack') me = p.uid; });
    stop = firebase.firestore(BOLD.getApp()).collection('settings').doc('pageOwners').onSnapshot(function(s){ owners = (s.exists && s.data().owners) || {}; changed(); },
      function(err){ console.warn('[BOLD Page owner] not loaded', err && err.code); });
  });
  BOLD.onAccess(function(){ changed(); });
})();
