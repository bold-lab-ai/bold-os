// Who owns the page you're on, in the line at its top right (monitor.js): Owned by Ana, and Claim ownership while the
// page has no owner of its own (page-owners.js: functions/page-owners.js says who then has it). Not on a page that
// shows one thing with people of its own (a project, a problem, an event, someone's profile): whoever owns that kind
// of page isn't whose thing it is. All of them are on owners.html.
(function(){
  var O = window.BoldOwners, T = window.BoldThings, esc = BOLD.escapeHtml, owners = null, stop = null, me = '', changed = function(){};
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
    out.push(o ? word('mnTipOwner', '<a class="mn-open mn-owner" href="person.html?id=' + encodeURIComponent(o.owner.slackId) + '">Owned by ' + esc(o.owner.name || 'someone') + '</a>',
      'Responsible for this page, and asked to review every change to it.' + (own ? '' : o.key === O.SITE ? ' It has no owner of its own, so it’s with whoever owns BOLD.OS.' : ' It has no owner of its own, so it’s with whoever owns the ' + BOLD.areaName(at.area) + ' pages.'))
      : word('mnTipOwner', '<a class="mn-open" href="owners.html">No owner</a>', 'Nobody is responsible for this page yet. Click to see every page’s owner.'));
    if (!own && !(o && o.owner.slackId === me)) {
      var off = cannot(at.key);
      out.push(word('mnTipClaim', '<button type="button" class="mn-open mn-claim" aria-label="Claim ownership"' + (off ? ' aria-disabled="true"' : '') + '>Claim<span class="mn-long"> ownership</span></button>', off || 'Become responsible for this page, and review every change to it.'));
    }
    return out;
  }
  function claim(){
    var at = here(), o = at && O.ownerOf(owners, at.key, at.area), title = document.title.replace(/ \| BOLD Lab$/, '');
    if (!at || cannot(at.key)) return;
    if (at.key === 'page:index.html') title = 'Home';
    BOLD.confirmAction({ title: 'Become the owner of “' + title + '”?', go: 'Claim ownership', effects: ['Ask you to review the proposed changes to it that are open, and every one from now on',
      'Ask you to review each new pull request that changes it, on GitHub'].concat(o ? ['Notify ' + o.owner.name + ', who has it now'] : []) }).then(function(ok){
      if (!ok) return;
      firebase.app().functions('europe-west2').httpsCallable('pageOwner')({ key: at.key, area: at.area, claim: true, title: '“' + title + '”' }).catch(function(err){
        return BOLD.confirmAction({ always: true, title: 'You couldn’t claim it', warn: (err && err.message) || 'Try again.', go: 'OK', no: 'Close' });
      });
    });
  }
  document.addEventListener('click', function(e){ if (e.target.closest && e.target.closest('.mn-claim')) claim(); });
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
