// Who owns the page you're on, in the line at its top right (monitor.js): Owned by Ana, and Claim ownership while the
// page has no owner of its own. The name opens a box to ask about the page, Jude or its owner (page-owners.js: functions/page-owners.js says who then has it). Not on a page that
// shows one thing with people of its own (a project, a problem, an event, someone's profile): whoever owns that kind
// of page isn't whose thing it is. All of them are on owners.html.
(function(){
  var O = window.BoldOwners, T = window.BoldThings, esc = BOLD.escapeHtml, owners = null, stop = null, panel = null, me = '', changed = function(){};
  if (!O || !T) return;
  function here(){
    var sh = document.getElementById('shell');
    return O.pageAt(location.pathname, T.parse(T.pageThing(location.pathname, location.search, location.hash)), (sh && sh.getAttribute('data-area')) || '');
  }
  function word(id, inner, tip){ return '<span class="mn-word">' + inner.replace('>', ' aria-describedby="' + id + '">') + '<span class="mn-tip" role="tooltip" id="' + id + '">' + esc(tip) + '</span></span>'; }
  // Why they can't claim it, as the server has it (branches.js cannotDecide): an owner reviews the changes to it.
  function cannot(key){
    if (BOLD.isFullWrite()) return '';
    if (key === 'handbook/boldiquette') return 'Only PIs and admins can own the BOLDiquette: they review changes to it.';
    return ['internal', 'staff', 'exec'].indexOf(BOLD.myGroup()) < 0 ? 'Only BOLD-internal members, PIs and admins can own a page: they review changes to it.' : '';
  }
  // The line's words, each in an .mn-word; none until the owners are known, or where there's nothing to say.
  function words(){
    var at = owners && here();
    if (!at) return [];
    var o = O.ownerOf(owners, at.key, at.area), own = o && o.key === at.key, out = [];
    out.push(o ? word('mnTipOwner', '<button type="button" class="mn-open mn-owner" aria-haspopup="dialog" aria-expanded="' + !!panel + '">Owned by ' + esc(o.owner.name || 'someone') + '</button>',
      'Responsible for this page, and asked to review every change to it. Click to ask about it.' + (own ? '' : o.key === O.SITE ? ' It has no owner of its own, so it’s with whoever owns BOLD.OS.' : ' It has no owner of its own, so it’s with whoever owns the ' + BOLD.areaName(at.area) + ' pages.'))
      : word('mnTipOwner', '<button type="button" class="mn-open mn-owner" aria-haspopup="dialog" aria-expanded="' + !!panel + '">No owner</button>', 'Nobody is responsible for this page yet. Click to ask about it.'));
    if (!own && !(o && o.owner.slackId === me)) {
      var off = cannot(at.key);
      out.push(word('mnTipClaim', '<button type="button" class="mn-open mn-claim" aria-label="Claim ownership"' + (off ? ' aria-disabled="true"' : '') + '>Claim<span class="mn-long"> ownership</span></button>', off || 'Become responsible for this page, and review every change to it.'));
    }
    return out;
  }
  function titleHere(at){ return at.key === 'page:index.html' ? 'Home' : document.title.replace(/ \| BOLD Lab$/, ''); }
  // A question about the page: asked to Jude, or to its owner on Slack (their DM, which they send themselves).
  function close(){ if (!panel) return; panel.remove(); panel = null; changed(); }
  function openPanel(box){
    var at = here(), o = at && O.ownerOf(owners, at.key, at.area);
    if (!at) return;
    var name = (o && o.owner.name) || 'the owner', mine = o && o.owner.slackId === me, off = BOLD.can('conversations', 'view') ? '' : BOLD.cannotReason('conversations', 'view');
    panel = document.createElement('form');
    panel.className = 'mn-list mn-ask'; panel.noValidate = true;
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'I have a question');
    panel.innerHTML = '<div class="mn-title">I have a question</div><p class="mn-note">' + (!o ? 'Nobody owns it yet, but Jude may know.' : mine ? 'You own it.' : '<a href="person.html?id=' + encodeURIComponent(o.owner.slackId) + '">' + esc(name) + '</a> owns it. Jude may know already.') + '</p>' +
      '<textarea class="no-tags" rows="3" maxlength="3500" aria-label="Your question" placeholder="Your question…"></textarea>' +
      '<div class="mn-ask-go"><button type="submit" class="btn-box is-primary"' + (off ? ' disabled title="' + esc(off) + '"' : '') + '>Ask Jude</button>' +
      (!o || mine ? '' : '<button type="button" class="btn-box mn-slack">Message ' + esc(name.split(' ')[0]) + ' on Slack</button>') + '</div>';
    box.appendChild(panel);
    changed();
    var text = panel.querySelector('textarea'), title = titleHere(at), url = location.href;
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
    if (o && !mine) panel.querySelector('.mn-slack').addEventListener('click', function(){
      var q = text.value.trim();
      close();
      BOLD.slackMessage({ title: 'Ask ' + name + ' about “' + title + '”', to: o.owner, text: 'Hi ' + name.split(' ')[0] + ', a question about “' + title + '” on BOLD.OS (' + url + '): ' + q });
    });
  }
  function claim(){
    var at = here(), o = at && O.ownerOf(owners, at.key, at.area);
    if (!at || cannot(at.key)) return;
    var title = titleHere(at);
    BOLD.confirmAction({ title: 'Become the owner of “' + title + '”?', go: 'Claim ownership', effects: ['Ask you to review the proposed changes to it that are open, and every one from now on',
      'Ask you to review each new pull request that changes it, on GitHub'].concat(o ? ['Notify ' + o.owner.name + ', who has it now'] : []) }).then(function(ok){
      if (!ok) return;
      firebase.app().functions('europe-west2').httpsCallable('pageOwner')({ key: at.key, area: at.area, claim: true, title: '“' + title + '”' }).catch(function(err){
        return BOLD.confirmAction({ always: true, title: 'You couldn’t claim it', warn: (err && err.message) || 'Try again.', go: 'OK', no: 'Close' });
      });
    });
  }
  document.addEventListener('click', function(e){
    var t = e.target, owner = t.closest && t.closest('.mn-owner');
    if (owner) { var box = owner.closest('.mn-line'); if (panel) close(); else openPanel(box); return; }
    if (panel && !panel.contains(t)) close();
    if (t.closest && t.closest('.mn-claim')) claim();
  });
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && panel) { close(); var b = document.querySelector('.mn-owner'); if (b) b.focus(); } });
  BOLD.pageOwner = { words: words, onChange: function(fn){ changed = fn; } };
  BOLD.onUser(function(user){
    if (stop) { stop(); stop = null; }
    owners = null; me = '';
    if (!user || !firebase.firestore) { changed(); return; }
    (user.providerData || []).forEach(function(p){ if (p && p.providerId === 'oidc.slack') me = p.uid; });
    stop = firebase.firestore(BOLD.getApp()).collection('settings').doc('pageOwners').onSnapshot(function(s){ owners = (s.exists && s.data().owners) || {}; changed(); },
      function(err){ console.warn('[BOLD Page owner] not loaded', err && err.code); });
  });
  BOLD.onAccess(function(){ changed(); });
})();
