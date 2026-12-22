/* Shared client behaviour for every page. The chrome itself (masthead, sidebar,
   gate, footer) is static HTML from src/_includes; this file only wires it up:
   Firebase auth, the signed-in masthead, gating, and the sidebar. Loaded in
   <head> after the Firebase SDK tags; the layout's inline BOLD.mount*() calls
   run as the parser reaches each piece, so state is right before first paint.

   Page code talks to auth through BOLD.onUser / BOLD.signIn / BOLD.signOut /
   BOLD.getApp instead of initialising Firebase itself. Config comes from
   window.BOLD_CONFIG, written by the layout from src/_data/site.js. */
(function(){
  var BOLD = window.BOLD = window.BOLD || {};

  BOLD.firebaseConfig = window.BOLD_CONFIG;
  // The local test copy (scripts/test-site.sh): Auth, Firestore and Functions in the emulators.
  BOLD.useAuthEmulator = !!window.BOLD_TEST;
  // Each Pages host serves its own redirect helper at /__/auth/ (docs/OS-DOMAIN.md).
  // Keep the GitHub default on the old URL. Local development on the real database
  // still uses Firebase's domain and a popup, since a redirect would be cross-site.
  var isLocalDev = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  if ((isLocalDev || location.origin === 'https://os.bold-lab.ai') && BOLD.firebaseConfig && !window.BOLD_TEST) {
    BOLD.firebaseConfig = Object.assign({}, BOLD.firebaseConfig, {
      authDomain: isLocalDev ? 'bold-d7ff2.firebaseapp.com' : 'os.bold-lab.ai'
    });
  }

  // Under every field where someone adds a link to something outside BOLD.OS (BOLDiquette › Who can
  // do what: everyone signed in sees everything, links too; what's behind one is whoever added it's to share).
  BOLD.LINK_NOTE = 'Everyone signed in to BOLD.OS sees this link. Who can open what it points to is up to you.';
  BOLD.linkNote = function(){ return '<p class="event-form-hint link-note">' + BOLD.LINK_NOTE + '</p>'; };
  BOLD.escapeHtml = function(s){
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){
      return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c];
    });
  };
  // Text → a lowercase-and-hyphens name for a URL or an anchor.
  // The button beside a search box that opens its filters (Conversations, Network). open: whether they are; n: how many are set.
  BOLD.filterButton = function(open, n){
    var says = n ? 'Filters (' + n + ' set)' : 'Filters';
    return '<button type="button" class="bs-filterbtn' + (n ? ' is-on' : '') + '" aria-expanded="' + !!open + '" aria-label="' + says + '" title="' + says + '"><svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M2 3h12l-4.6 5.4V13l-2.8 1.2V8.4z"/></svg><span class="bs-filter-n"' + (n ? '' : ' hidden') + '>' + (n || '') + '</span></button>';
  };
  BOLD.slugify = function(s){
    return String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  };
  var esc = BOLD.escapeHtml;

  // Images in Markdown (#193): ![alt](https://…), as markdown.js and an abstract
  // (card-model.js) show them. A Drive file's link (what md-images.js uploads, or one
  // shared from Drive) shows its image; if Drive won't serve the file itself (an SVG,
  // say), its preview. Clicking an image opens it. Sent without a referrer: Google refuses
  // images asked for from some pages (localhost: 429), and it needn't know the page. url: unescaped.
  BOLD.IMAGE = /!\[([^\]]*)\]\((https:\/\/[^)\s]+)\)/g;
  BOLD.driveId = function(url){
    var m = /^https:\/\/drive\.google\.com\/(?:file\/d\/([\w-]{10,100})|(?:open|uc)\?(?:[^#]*&)?id=([\w-]{10,100}))/.exec(String(url || ''));
    return m ? m[1] || m[2] : '';
  };
  BOLD.imageHtml = function(alt, url){
    var id = BOLD.driveId(url);
    var src = id ? 'https://lh3.googleusercontent.com/d/' + id : url;
    return '<a class="md-img-link" href="' + esc(url) + '" target="_blank" rel="noopener"><img class="md-img" src="' + esc(src) + '" alt="' + esc(alt) + '" loading="lazy" referrerpolicy="no-referrer"' +
      (id ? ' data-fallback="' + esc('https://drive.google.com/thumbnail?id=' + id + '&sz=w1600') + '"' : '') + '></a>';
  };
  document.addEventListener('error', function(e){
    var t = e.target, f = t && t.tagName === 'IMG' && t.getAttribute('data-fallback');
    if (f) { t.removeAttribute('data-fallback'); t.src = f; }
  }, true);
  // A file into the lab's Google Drive, through one of the callables that do it
  // (presentationFile, markdownImage): the callable opens a resumable upload (args + the
  // file's name, type and size → { url }), the browser sends the file there itself, then
  // the callable shares it (args + { file: its id } → { url }). progress(0–100), optional.
  // → Promise of that last reply's data.
  BOLD.driveUpload = function(callable, args, file, progress){
    var call = function(more){ return firebase.app().functions('europe-west2').httpsCallable(callable)(Object.assign({}, args, more)); };
    return call({ name: file.name, type: file.type, size: file.size }).then(function(r){
      return new Promise(function(ok, no){
        var x = new XMLHttpRequest();
        x.open('PUT', r.data.url);
        if (progress) x.upload.onprogress = function(e){ if (e.lengthComputable) progress(Math.round(100 * e.loaded / e.total)); };
        x.onload = function(){ var j = null; try { j = JSON.parse(x.responseText); } catch (e){} if (x.status < 300 && j && j.id) ok(j.id); else no(new Error('Google Drive said ' + x.status + '.')); };
        x.onerror = function(){ no(new Error('The upload didn’t go through.')); };
        x.send(file);
      });
    }).then(function(id){ return call({ file: id }); }).then(function(r){ return r.data; });
  };

  /* ---------- copy boxes ---------- */

  // The site's one way to offer text to copy: a code box with the clipboard
  // icon inside it, top right (.copy-box in bold.css). Any .copy-btn copies the
  // text of the <pre> beside it and shows a tick for a moment.
  var ICON_COPY = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
  var ICON_DONE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
  // Icons for .icon-btn buttons: edit, and move up and down.
  // Guides with a page of their own elsewhere (guides/{slug} → its page): edited
  // like any guide, but not listed under How to (BOLD LLM: no longer a guide, its page is in the code). guide.html?guide=<slug> goes there.
  BOLD.GUIDE_PAGES = { 'get-started-at-bold': 'get-started.html', 'bold-llm': 'bold-llm.html' };
  // Its page in Who can see what, when not How to's (firestore.rules guideArea, functions/access.js GUIDE_AREAS).
  BOLD.GUIDE_AREAS = { 'get-started-at-bold': 'get-started' };
  BOLD.guideHref = function(slug){ return BOLD.GUIDE_PAGES[slug] || 'guide.html?guide=' + encodeURIComponent(slug); };

  // The lab's Slack workspace, for links into the Slack app (tags).
  BOLD.SLACK_TEAM = 'T0B7DUVFEM8';

  // Tags: @[Name](SlackId) in any text people write (mentions.js) reads as @Name,
  // linking to their profile in the Slack app (Slack's slack://user link). Pages
  // show text as it's stored; this turns the tags in it into links wherever it
  // appears, except in boxes being edited, code and .no-tags.
  BOLD.TAG = /@\[([^\]]+)\]\((U[A-Z0-9]+|agent:[a-z]+)\)/g;
  // Whom a tag names: an AI agent by its name now (agents.js), whatever it was called when tagged.
  BOLD.tagName = function(name, id){ var a = id.indexOf('agent:') === 0 && BOLD.agents && BOLD.agents.get(id.slice(6)); return a ? a.name : name; };
  // An AI agent's (agents.js) opens its page.
  BOLD.tagHtml = function(name, id){
    if (id.indexOf('agent:') === 0) return '<a class="md-mention" href="person.html?id=agent-' + id.slice(6) + '">@' + BOLD.escapeHtml(BOLD.tagName(name, id)) + '</a>';
    return '<a class="md-mention" href="slack://user?team=' + BOLD.SLACK_TEAM + '&amp;id=' + id + '" title="Open in Slack">@' + BOLD.escapeHtml(name) + '</a>';
  };
  var TAG_SKIP = 'textarea, input, script, style, pre, code, [contenteditable], .no-tags';
  function showTags(node){
    var texts = [];
    if (node.nodeType === 3) texts.push(node);
    else if (node.nodeType === 1) {
      var walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) texts.push(walk.currentNode);
    }
    texts.forEach(function(t){
      var v = t.nodeValue;
      if ((v.indexOf('](U') === -1 && v.indexOf('](agent:') === -1) || !t.parentNode || !t.parentElement || t.parentElement.closest(TAG_SKIP)) return;
      var html = BOLD.escapeHtml(v).replace(BOLD.TAG, function(all, name, id){ return BOLD.tagHtml(name.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'"), id); });
      var span = document.createElement('span');
      span.innerHTML = html;
      var frag = document.createDocumentFragment();
      while (span.firstChild) frag.appendChild(span.firstChild);
      t.parentNode.replaceChild(frag, t);
    });
  }
  document.addEventListener('DOMContentLoaded', function(){
    showTags(document.body);
    new MutationObserver(function(list){
      list.forEach(function(m){
        if (m.type === 'characterData') showTags(m.target);
        else Array.prototype.forEach.call(m.addedNodes, showTags);
      });
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  BOLD.ICON_PENCIL = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M11.6 1.6a1.5 1.5 0 0 1 2.1 0l.7.7a1.5 1.5 0 0 1 0 2.1L5.6 13.2l-3.5.9.9-3.5 8.6-9zM10.9 3.7l1.4 1.4 1.1-1.1-1.4-1.4-1.1 1.1z"/></svg>';
  // An AI at work: its words, a wave running along them (bold.css .ai-wave), the same everywhere (the home page's
  // letter being written, an agent working on a card). → the HTML, labelled with `text` for screen readers.
  BOLD.waveHtml = function(text){
    return '<span class="ai-wave" aria-label="' + BOLD.escapeHtml(text) + '">' + Array.from(String(text)).map(function(ch, i){
      return '<span aria-hidden="true" style="animation-delay:' + (i * 0.045).toFixed(3) + 's">' + (ch === ' ' ? '&nbsp;' : BOLD.escapeHtml(ch)) + '</span>'; }).join('') + '</span>';
  };
  // Edit, as a pencil, the same everywhere a part of a page is edited in place (a title, a row, an abstract: projects,
  // problems, cards, Internal Review). `attrs`: the button's own (data-edit…); `off`: why it can't, if it can't (then
  // disabled, said on hovering); `what`: what it edits, said to screen readers and on hovering ("Edit the title").
  BOLD.pencilButton = function(attrs, off, what, cls){
    var say = 'Edit' + (what ? ' ' + what : '');
    return '<button type="button" class="btn-text detail-inline-edit pencil-edit' + (cls ? ' ' + cls : '') + '"' + (attrs || '') + ' aria-label="' + BOLD.escapeHtml(say) + '"' +
      ' title="' + BOLD.escapeHtml(off || say) + '"' + (off ? ' disabled' : '') + '>' + BOLD.ICON_PENCIL + '</button>';
  };
  BOLD.titleEditButton = function(attrs, off, cls){ return BOLD.pencilButton(attrs, off, 'the title', 'title-edit' + (cls ? ' ' + cls : '')); };
  BOLD.ICON_UP = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5"/></svg>';
  BOLD.ICON_DOWN = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3v10M3.5 8.5 8 13l4.5-4.5"/></svg>';
  // Switching tabs leaves the tab bar where it is on screen: runs change() (which may
  // redraw), then scrolls so the bar (a selector, found again after) sits where it
  // was. When the new tab is shorter, `container` (an element that isn't redrawn,
  // holding the tabs) keeps the height that takes, until the next switch.
  BOLD.switchTab = function(bar, container, change){
    var before = document.querySelector(bar);
    var top = before ? before.getBoundingClientRect().top : null;
    container.style.minHeight = '';
    change();
    var after = document.querySelector(bar);
    if (top === null || !after) return;
    var y = after.getBoundingClientRect().top + window.scrollY - top;
    // Checked again after each top-up: margins inside the container change what it adds.
    for (var i = 0; i < 3; i++){
      var short = y + window.innerHeight - document.documentElement.scrollHeight;
      if (short <= 0) break;
      container.style.minHeight = container.offsetHeight + short + 'px';
    }
    // Instant: the page scrolls smoothly (bold.css), which would show a jump and a glide back.
    window.scrollTo({ top: Math.max(0, y), behavior: 'instant' });
  };
  // A ⋯ menu (shared): a button opening a short list of actions, styled as the masthead's menus.
  // items: [{ label, cls, attrs (an HTML attribute string), danger, off (the reason it's greyed out) }].
  // The page handles the items' clicks by their class, as for any button; choosing one closes the menu.
  BOLD.moreMenuHtml = function(items, label){
    return '<span class="more-menu"><button type="button" class="more-menu-btn" aria-haspopup="true" aria-expanded="false" title="' + esc(label || 'More') + '" aria-label="' + esc(label || 'More') + '">\u22ef</button>' +
      // Spans and buttons only, so it can sit anywhere, a paragraph included (a list there would end it).
      '<span class="mast-menu more-menu-list" role="menu" hidden>' + items.filter(Boolean).map(function(i){
        return '<button type="button" role="menuitem" class="' + esc(i.cls || '') + (i.danger ? ' is-danger' : '') + '"' + (i.attrs || '') +
          (i.off ? ' disabled title="' + esc(i.off) + '"' : '') + '>' + esc(i.label) + '</button>';
      }).join('') + '</span></span>';
  };
  document.addEventListener('click', function(e){
    var btn = e.target.closest && e.target.closest('.more-menu-btn');
    Array.prototype.forEach.call(document.querySelectorAll('.more-menu-list:not([hidden])'), function(l){
      if (btn && l.previousElementSibling === btn) return;
      l.hidden = true; if (l.previousElementSibling) l.previousElementSibling.setAttribute('aria-expanded', 'false');
    });
    if (!btn) return;
    var list = btn.nextElementSibling, open = !!list && list.hidden;
    if (!list) return;
    list.hidden = !open; btn.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('keydown', function(e){
    if (e.key !== 'Escape') return;
    Array.prototype.forEach.call(document.querySelectorAll('.more-menu-list:not([hidden])'), function(l){ l.hidden = true; l.previousElementSibling.setAttribute('aria-expanded', 'false'); l.previousElementSibling.focus(); });
  });
  BOLD.copyBoxHtml = function(text){
    return '<div class="copy-box"><pre><code>' + esc(text) + '</code></pre>' +
      '<button type="button" class="copy-btn" aria-label="Copy" title="Copy">' + ICON_COPY + '</button></div>';
  };
  document.addEventListener('click', function(e){
    var btn = e.target.closest && e.target.closest('.copy-btn');
    if (!btn) return;
    var pre = btn.parentNode.querySelector('pre');
    if (!pre || !navigator.clipboard) return;
    navigator.clipboard.writeText(pre.textContent).then(function(){
      btn.innerHTML = ICON_DONE; btn.classList.add('is-done'); btn.setAttribute('aria-label', 'Copied'); btn.title = 'Copied';
      clearTimeout(btn._reset);
      btn._reset = setTimeout(function(){
        btn.innerHTML = ICON_COPY; btn.classList.remove('is-done'); btn.setAttribute('aria-label', 'Copy'); btn.title = 'Copy';
      }, 1500);
    }).catch(function(err){ console.error('[BOLD Lab] copying failed', err); });
  });

  // Before anything that reaches outside BOLD.OS (Slack, Google Calendar and Drive,
  // GitHub, email, messages to people): what will happen, then Go ahead or Cancel.
  // o: { title, effects: [text or { text, key }], go }. An effect with a key is optional:
  // it has a tick box, ticked, and unticking it skips it. Resolves false, or to go ahead
  // { skip: { key: true } } for what was unticked. "Don't ask me again"
  // skips it for good for this person: prefs/{uid} { skipConfirm }, turned back on
  // from their profile (BOLD.setSkipConfirm); kept in this browser too, to answer at once.
  var skipConfirm = null;
  function skipKey(){ var u = auth && auth.currentUser; return u ? 'boldSkipConfirm:' + u.uid : ''; }
  function loadSkip(){
    var u = auth && auth.currentUser;
    if (!u) { skipConfirm = null; return Promise.resolve(false); }
    try { var c = localStorage.getItem(skipKey()); if (c !== null) skipConfirm = c === '1'; } catch (e){}
    if (!firebase.firestore) return Promise.resolve(!!skipConfirm);
    return firebase.firestore(BOLD.getApp()).collection('prefs').doc(u.uid).get().then(function(d){
      skipConfirm = !!(d.exists && d.data().skipConfirm);
      try { localStorage.setItem(skipKey(), skipConfirm ? '1' : '0'); } catch (e){}
      return skipConfirm;
    }).catch(function(){ return !!skipConfirm; });
  }
  BOLD.getSkipConfirm = function(){ return skipConfirm !== null ? Promise.resolve(skipConfirm) : loadSkip(); };
  BOLD.setSkipConfirm = function(on){
    var u = auth && auth.currentUser;
    if (!u) return Promise.reject(new Error('Sign in first.'));
    skipConfirm = !!on;
    try { localStorage.setItem(skipKey(), on ? '1' : '0'); } catch (e){}
    // Merged: prefs may also hold homeLetter (each person's letter choice, before it was the lab's alone, 2026-11-11).
    return firebase.firestore(BOLD.getApp()).collection('prefs').doc(u.uid).set({ skipConfirm: !!on, at: Date.now() }, { merge: true });
  };
  // A proposed change (the BOLDiquette, a guide, a skill, a tool) tells every PI and admin on
  // Slack when it's proposed, edited, withdrawn or decided (functions/index.js onProposed,
  // onProposalDecided): asked every time, as it reaches them all. what: propose | edit |
  // withdraw | accept | decline | restore; who: whoever proposed it (accept, decline); more:
  // what else it does (["Every agent gets it at once"]). → Promise of true to go ahead.
  BOLD.confirmProposal = function(what, who, more){
    var them = who ? who + ', who proposed it,' : 'whoever proposed it';
    var o = {
      propose: ['Propose it?', 'Propose it', 'Send every PI and admin a Slack message asking them to review it'],
      restore: ['Propose restoring it?', 'Propose it', 'Send every PI and admin a Slack message asking them to review it'],
      edit: ['Update your proposed change?', 'Update it', 'Tell every PI and admin on Slack what it is now'],
      withdraw: ['Withdraw your proposed change?', 'Withdraw it', 'Tell every PI and admin on Slack it’s withdrawn'],
      accept: ['Accept it?', 'Accept it', 'Tell ' + them + ' on Slack that you accepted it, and the other PIs and admins'],
      decline: ['Decline it?', 'Decline it', 'Tell ' + them + ' on Slack that you declined it, and the other PIs and admins'],
    }[what];
    return BOLD.confirmAction({ title: o[0], go: o[1], effects: (more || []).concat([o[2]]), always: true });
  };
  // Every change to the BOLDiquette, a guide, a skill or a tool is a commit on a branch (#324, functions/branches.js):
  // on the branch you're on, or, on main, on a new one opened with it, which you're then on. target:
  // { collection, slug }; change: { kind, partId?, before, after, note, … } → Promise of { id, num, opened }, or a
  // rejection { cancelled: true } if they don't go ahead. Asks first when it tells anyone: opening one tells every
  // PI and admin; a first commit to someone else's tells whoever opened it. o.draft (Save draft), on main: opens it as a
  // draft, telling nobody, until it's marked ready on its page.
  BOLD.commit = function(target, change, o){
    o = o || {};
    var id = BOLD.branchId(), u = auth && auth.currentUser, me = String((u && u.email) || '').toLowerCase();
    var ask = id ? firebase.firestore(BOLD.getApp()).collection('branches').doc(id).get().then(function(s){
        var b = s.exists ? s.data() : null;
        if (!b || b.status === 'draft' || (b.contributors || []).indexOf(me) >= 0) return true;
        return BOLD.confirmAction({ title: 'Commit to “' + (b.title || 'this proposal') + '”?', go: 'Commit',
          effects: ['Add your change to ' + ((b.by && b.by.name) || 'its author') + '’s proposed change', 'Tell ' + ((b.by && b.by.name) || 'them') + ' on Slack that you committed to it'], always: true });
      }) : o.draft ? Promise.resolve(true) : BOLD.confirmProposal(o.restore ? 'restore' : 'propose');
    return ask.then(function(ok){
      if (!ok) throw { cancelled: true };
      var data = { target: target, change: change };
      if (id) data.on = id;   // not `branch`: every call carries that (viewAsCalls), and the server takes it off
      else if (o.draft) data.draft = true;
      return firebase.app().functions('europe-west2').httpsCallable('branchCommit')(data);
    }).then(function(r){
      var d = (r && r.data) || {};
      if (!id) BOLD.setBranch({ id: d.id, num: d.num || 0, title: change.note || 'Draft', draft: !!o.draft, targets: [target.collection + '/' + target.slug] }, { quiet: true });
      else if (branch && (branch.targets || []).indexOf(target.collection + '/' + target.slug) < 0) { branch.targets = (branch.targets || []).concat([target.collection + '/' + target.slug]); try { sessionStorage.setItem('boldBranch', JSON.stringify(branch)); } catch (e){} }
      return { id: d.id, num: d.num || 0, opened: !id };
    });
  };
  // The same, asked every time ("Don't ask me again" doesn't skip it): for what reaches many
  // people or leaves BOLD.OS (Calendar, Slack or GitHub invitations, emails, a whole group).
  BOLD.confirmAlways = function(o){ return BOLD.confirmAction(Object.assign({}, o, { always: true })); };
  // A Slack DM to someone, from a template they edit (2026-11-03: PAN-BOLD's "Talk to the lead").
  // Slack can't prefill a DM from a link, so: the text, editable; Copy and open Slack copies it and opens
  // their DM in the Slack app (slack://user, BOLD's workspace: site.js slackTeam), where they paste it and
  // send it themselves. Nothing is sent from here. o: { title, to: { name, slackId }, text, note }.
  BOLD.slackMessage = function(o){
    var d = document.createElement('dialog'), team = window.BOLD_SLACK_TEAM || '', id = (o.to && o.to.slackId) || '';
    var off = !id || !team ? ' disabled title="' + esc((o.to && o.to.name ? o.to.name : 'They') + ' isn’t on the BOLD Slack') + '"' : '';
    d.className = 'confirm-dialog slack-msg';
    d.innerHTML = '<h2>' + esc(o.title || 'Message on Slack') + '</h2>' +
      (o.note ? '<p>' + esc(o.note) + '</p>' : '') +
      '<label class="slack-msg-label" data-draft-scope="slack-msg:' + esc(id || '') + '">Your message to ' + esc((o.to && o.to.name) || 'them') + '<textarea class="slack-msg-text no-tags" rows="6">' + esc(o.text || '') + '</textarea></label>' +
      '<p class="slack-msg-hint">It opens your direct message with them in Slack: paste it there, change it as you like, and send it.</p>' +
      '<div class="confirm-actions"><button class="btn-box" type="button" data-no>Cancel</button>' +
      '<button class="btn-box is-primary" type="button" data-yes' + off + '>Copy and open Slack</button></div>';
    document.body.appendChild(d);
    var close = function(){ d.close(); d.remove(); };
    d.querySelector('[data-no]').addEventListener('click', close);
    d.addEventListener('cancel', function(e){ e.preventDefault(); close(); });
    d.querySelector('[data-yes]').addEventListener('click', function(){
      var text = d.querySelector('.slack-msg-text').value;
      var go = function(){ location.href = 'slack://user?team=' + encodeURIComponent(team) + '&id=' + encodeURIComponent(id); close(); };
      (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(go, go);
    });
    d.showModal();
    d.querySelector('.slack-msg-text').focus();
  };

  BOLD.confirmAction = function(o){
    // o.always: asked even with "Don't ask me again" (it reaches many people), and not offered.
    return (o.always ? Promise.resolve(false) : BOLD.getSkipConfirm()).then(function(skip){
      if (skip) return { skip: {} };
      return new Promise(function(resolve){
        var d = document.createElement('dialog');
        d.className = 'confirm-dialog';
        // o.warn: a risk to weigh before going ahead (e.g. a private Slack channel's text reaching more people).
        d.innerHTML = '<h2>' + esc(o.title || 'Go ahead?') + '</h2>' + (o.warn ? '<p class="confirm-warn" role="alert">' + esc(o.warn) + '</p>' : '') +
          ((o.effects || []).length ? '<p>This will:</p><ul>' + o.effects.map(function(e){
            return e.key ? '<li class="confirm-opt"><label><input type="checkbox" checked data-key="' + esc(e.key) + '"> ' + esc(e.text) + '</label></li>' : '<li>' + esc(e.text || e) + '</li>';
          }).join('') + '</ul>' : '') +
          (auth && auth.currentUser && !o.always ? '<label class="confirm-skip"><input type="checkbox"> Don’t ask me again (you can turn it back on in your profile)</label>' : '') +
          // o.no: the button that doesn't go ahead, when "Cancel" would be read as the action (Cancel occurrence).
          '<div class="confirm-actions"><button class="btn-box" type="button" data-no>' + esc(o.no || 'Cancel') + '</button>' +
          '<button class="btn-box is-primary" type="button" data-yes>' + esc(o.go || 'Go ahead') + '</button></div>';
        document.body.appendChild(d);
        var done = function(yes){
          var skip = d.querySelector('.confirm-skip input');
          if (yes && skip && skip.checked){
            BOLD.setSkipConfirm(true).catch(function(err){ console.error('[BOLD Lab] saving the setting failed', err); });
          }
          var skipped = {};
          Array.prototype.forEach.call(d.querySelectorAll('[data-key]'), function(c){ if (!c.checked) skipped[c.getAttribute('data-key')] = true; });
          d.close(); d.remove(); resolve(yes ? { skip: skipped } : false);
        };
        d.querySelector('[data-yes]').addEventListener('click', function(){ done(true); });
        d.querySelector('[data-no]').addEventListener('click', function(){ done(false); });
        d.addEventListener('cancel', function(e){ e.preventDefault(); done(false); });
        d.showModal();
        d.querySelector('[data-yes]').focus();
      });
    });
  };

  var hint = null;
  try { hint = JSON.parse(localStorage.getItem('boldAuthHint') || 'null'); } catch (e){}
  // Signed in last visit: lets page CSS keep "sign in" panels out of the first paint.
  if (hint) document.documentElement.classList.add('auth-hint');

  // View as (#172; functions/index.js onCall): a PI or admin sees the site as a lower group,
  // in this tab, until they stop (the eye chip's panel, or the bar it shows). Every callable then
  // carries viewAs; the server honours it for PIs and admins only, and getMyAccess says so
  // (access.viewAs). The rules still read as them, so data a page reads straight from the
  // database is theirs: the page hides what that group wouldn't see.
  var VIEW_AS = ['staff', 'internal', 'associate', 'pan'];
  var viewAs = null;
  try { viewAs = sessionStorage.getItem('boldViewAs'); } catch (e){}
  if (VIEW_AS.indexOf(viewAs) < 0) viewAs = null;
  BOLD.viewAs = function(){ return viewAs; };
  // The pages' caches of what the server sent are for the other view.
  function dropCaches(){
    try {
      Object.keys(localStorage).forEach(function(k){
        if (/^(boldProfile:|boldProject:|boldProjects:|boldBoardsIndex:|boldAccess$|boldBranches$)/.test(k) && k !== 'boldProjects:view') localStorage.removeItem(k);
      });
    } catch (e){}
  }
  BOLD.setViewAs = function(g){
    try { if (VIEW_AS.indexOf(g) >= 0) sessionStorage.setItem('boldViewAs', g); else sessionStorage.removeItem('boldViewAs'); } catch (e){}
    dropCaches();
    location.reload();
  };

  // Branches (#177; of the whole site since #324, 2026-11-11): the site as an open branch would make it, like
  // checking out a git branch. Every change to the BOLDiquette, a guide, a skill or a tool is a commit on one
  // (functions/branches.js), chosen on the Version pill under the eye chip, or opened by proposing a change, for this
  // tab until you go back to main. Each page shows its part of it, and what you change there is committed to it
  // (pages/guide.js, skill.js, tool.js); one that changes Who can see what applies its table here (levelFor) and, for
  // PIs and admins, on the server too (every callable carries `branch`: functions/index.js onCall).
  // branch: { ref ('branches/<id>'), id, num, title, url (its page, proposal.html?b=), by, targets (the pages it
  // changes, 'collection/slug'), pages? (its table) } or null. ?branch=<id> in the address (a link to one) picks it;
  // `branches` fills in the rest. A link from before (a proposal's path) is its branch: they share their id.
  var BRANCH_REF = /^branches\/[A-Za-z0-9]{1,40}$/;
  var OLD_REF = /^(handbook|guides|skills|agentTools)\/[a-z0-9_-]{1,64}\/proposals\/([A-Za-z0-9]{1,40})$/;
  function branchRef(r){ r = String(r || ''); var m = OLD_REF.exec(r); return m ? 'branches/' + m[2] : /^[A-Za-z0-9]{1,40}$/.test(r) ? 'branches/' + r : r; }
  var branch = null;
  try { branch = JSON.parse(sessionStorage.getItem('boldBranch') || 'null'); } catch (e){}
  if (branch) branch.ref = branchRef(branch.ref);
  (function(){
    var linked = '';
    try { linked = branchRef(new URLSearchParams(location.search).get('branch') || ''); } catch (e){}
    if (BRANCH_REF.test(linked) && (!branch || branch.ref !== linked)) { branch = { ref: linked, id: linked.slice(9), title: '', url: '' }; try { sessionStorage.setItem('boldBranch', JSON.stringify(branch)); } catch (e){} }
  })();
  if (branch && !BRANCH_REF.test(branch.ref || '')) branch = null;
  BOLD.branch = function(){ return branch; };
  // The id of the branch you're on, or ''.
  BOLD.branchId = function(){ return branch ? branch.ref.slice(9) : ''; };
  // A page a branch changes ('collection/slug') → its address here.
  BOLD.targetPage = function(t){
    var m = /^(handbook|guides|skills|agentTools)\/(.+)$/.exec(String(t || ''));
    if (!m) {
      var li = /^([^\/]+)\/(.+)$/.exec(String(t || '')), l = li && BoldCollections.of(li[1]);
      return l && l.def.own ? l.store.open + encodeURIComponent(li[2]) : '';
    }
    if (m[1] === 'handbook') return 'boldiquette.html';
    if (m[1] === 'guides') return BOLD.GUIDE_PAGES[m[2]] || 'guide.html?guide=' + encodeURIComponent(m[2]);
    return (m[1] === 'skills' ? 'skill.html?skill=' : 'tool.html?tool=') + encodeURIComponent(m[2]);
  };
  // A branch's own page (pages/proposal.js).
  BOLD.branchPage = function(id){ return 'proposal.html?b=' + encodeURIComponent(id); };
  // b: a branch from `branches` (or { ref | id, num, title, by, targets }), or null for main. o.go: open the first
  // page it changes (else reload this one); o.quiet: no reload (a page that has just opened or shows it).
  BOLD.setBranch = function(b, o){
    var r = b && branchRef(b.ref || b.id);
    branch = r && BRANCH_REF.test(r) ? { ref: r, id: r.slice(9), num: b.num || 0, title: b.title || '', url: BOLD.branchPage(r.slice(9)), by: b.by || '', targets: b.targets || [], pages: b.pages || null, draft: !!b.draft } : null;
    try { if (branch) sessionStorage.setItem('boldBranch', JSON.stringify(branch)); else sessionStorage.removeItem('boldBranch'); } catch (e){}
    // Its details from `branches`, unless they're from there.
    if (!(o && o.known)) { try { sessionStorage.removeItem('boldBranches'); } catch (e){} branchList = null; }
    if (o && o.quiet) { drawAccess(); previewBar(); if (branch && !o.known && access && access.e) loadBranches(); return; }
    dropCaches();
    var here = location.pathname + location.search.replace(/([?&])branch=[^&]*&?/, '$1').replace(/[?&]$/, '');
    var to = here + (/^#proposals?(-|$)/.test(location.hash) ? '' : location.hash);
    // Going to it: here, if this is one of its pages; else the first of them.
    var page = location.pathname.split('/').pop() + location.search, ts = (branch && branch.targets) || [];
    var first = branch && o && o.go && !ts.some(function(t){ return BOLD.targetPage(t) === page; }) && BOLD.targetPage(ts[0]);
    if (first) { location.href = first; return; }
    if (to === location.pathname + location.search + location.hash) location.reload(); else location.replace(to);
  };
  // A page of this site from its full address (as the server gives it), so it opens here
  // whether the site is served from GitHub Pages or a preview.
  function pageOf(url){ try { var u = new URL(url, location.href); return u.pathname.split('/').pop() + u.search; } catch (e){ return url; } }

  // Every callable's data gets viewAs and branch, from wherever the page calls it.
  function viewAsCalls(){
    if (!(viewAs || branch) || !app || typeof app.functions !== 'function' || app.functions.viewAs) return;
    var plain = app.functions;
    var wrapped = function(){
      var f = plain.apply(app, arguments);
      if (f && f.httpsCallable && !f.httpsCallable.viewAs) {
        var hc = f.httpsCallable;
        f.httpsCallable = function(){
          var c = hc.apply(f, arguments);
          return function(d){
            var extra = {};
            if (viewAs) extra.viewAs = viewAs;
            if (branch) extra.branch = branch.ref;
            return c(d == null ? extra : typeof d === 'object' && !Array.isArray(d) ? Object.assign({}, d, extra) : d);
          };
        };
        f.httpsCallable.viewAs = true;
      }
      return f;
    };
    wrapped.viewAs = true;
    app.functions = wrapped;
  }

  /* ---------- Firebase + auth ---------- */

  var app = null, auth = null, authReady = false, current = null, listeners = [], photoUid = null;

  BOLD.getApp = function(){
    if (app) return app;
    try { app = firebase.apps.length ? firebase.app() : firebase.initializeApp(BOLD.firebaseConfig); } catch (e){ app = null; }
    if (window.BOLD_TEST && app) testEmulators(app);
    if (app) keepCopy(app);
    viewAsCalls();
    return app;
  };

  // What they've read is kept in this browser (Firestore's own copy, IndexedDB), so a page's live lists (onSnapshot)
  // show at once from it, then as the server has them; a get() still asks the server. A listener that acts on what it
  // gets (goes to another page, asks them something), rather than only drawing it, waits for the server's answer:
  // { includeMetadataChanges: true }, and not snap.metadata.fromCache.
  // Only for whoever is signed in, and theirs alone: wiped as they sign out, for someone else, and when their access
  // changes (copyFor). localStorage boldCopy: whose it is.
  var COPY = 'boldCopy', copyOf = '', leaving = false;
  window.addEventListener('beforeunload', function(){ leaving = true; });
  function keepCopy(a){
    if (keepCopy.done) return;
    keepCopy.done = true;
    try {
      if ((window.BOLD_PREVIEW && window.BOLD_PREVIEW.db) || !window.indexedDB || !firebase.firestore) return;
      var h = JSON.parse(localStorage.getItem('boldAuthHint') || 'null'), was = localStorage.getItem(COPY), me = (h && h.e) || '';
      var fs = firebase.firestore(a);
      if (typeof fs.enablePersistence !== 'function') return;
      // The browser deletes it before it's opened again, below: asked in that order.
      if (was !== null && was !== me) { dropCopy(a); localStorage.removeItem(COPY); }
      if (!me) return;
      copyOf = me;
      localStorage.setItem(COPY, me);
      // One tab at a time has it: another, or a browser that keeps none (a private window), loads from the server alone.
      // Not shared between tabs (synchronizeTabs): pages then sometimes waited 8 s for the one before to let go of it
      // (2 of 64, 2026-12-12; none of 192 this way).
      fs.enablePersistence().catch(function(){ copyOf = ''; });
    } catch (e){ copyOf = ''; console.warn('[BOLD Lab] no copy kept in this browser', e); }
  }
  function dropCopy(a){ indexedDB.deleteDatabase('firestore/' + a.name + '/' + a.options.projectId + '/main'); }
  // Signed out, or someone else: their copy goes, and the page starts again without it.
  function copyFor(user){
    keptFor((user && user.email) || '');
    if (!copyOf) {
      // Another tab's, or one from before.
      try { var was = localStorage.getItem(COPY); if (was !== null && was !== ((user && user.email) || '')) { localStorage.setItem(COPY, '-'); dropCopy(app); } } catch (e){}
      return;
    }
    if (user && user.email === copyOf) return;
    copyOf = '';
    try { localStorage.setItem(COPY, '-'); } catch (e){}   // not gone by the next page: wiped there
    var fs = firebase.firestore(app);
    fs.terminate().then(function(){ return fs.clearPersistence(); }).then(function(){ localStorage.removeItem(COPY); })
      .catch(function(err){ console.warn('[BOLD Lab] the copy goes with the next page', err && err.code); })
      .then(function(){ if (!leaving) location.reload(); });
  }
  // Their access as the server has it: changed since the copy was made, the next page starts a new one.
  function copyAccess(a){
    try {
      var sig = JSON.stringify([a.e, a.group, !!a.fullWrite, a.pages || {}]), was = localStorage.getItem('boldCopySig');
      localStorage.setItem('boldCopySig', sig);
      if (was && was !== sig && localStorage.getItem(COPY) !== null) localStorage.setItem(COPY, '-');   // whichever tab has it
      if (was && was !== sig) keptFor('');
    } catch (e){}
  }
  // What a page takes long to get (Network), kept whole in this browser to show at once next time, while it asks again:
  // BOLD.kept.get(key) → { at, value } or null, BOLD.kept.set(key, value), BOLD.kept.drop(). Wiped as the copy above is.
  // Not in a preview, nor while viewing as a group. localStorage boldKept: whose it is.
  var KEPT = 'boldKept';
  function keptFor(me){
    try {
      var was = localStorage.getItem(KEPT);
      if (was === null || was === me) return;
      localStorage.removeItem(KEPT); indexedDB.deleteDatabase(KEPT);
    } catch (e){}
  }
  function keptDo(mode, fn){
    return new Promise(function(ok, no){
      var o = indexedDB.open(KEPT, 1);
      o.onupgradeneeded = function(){ o.result.createObjectStore('kept'); };
      o.onerror = function(){ no(o.error); };
      o.onsuccess = function(){
        var d = o.result, t = d.transaction('kept', mode), r = fn(t.objectStore('kept'));
        d.onversionchange = function(){ d.close(); };   // another tab is wiping it
        t.oncomplete = function(){ d.close(); ok(r.result); };
        t.onerror = t.onabort = function(){ d.close(); no(t.error); };
      };
    });
  }
  function keptBy(){ return (window.BOLD_PREVIEW && window.BOLD_PREVIEW.db) || BOLD.viewAs() || !window.indexedDB || !current ? '' : current.email || ''; }
  BOLD.kept = {
    get: function(key){
      var me = keptBy();
      try { if (!me || localStorage.getItem(KEPT) !== me) return Promise.resolve(null); } catch (e){ return Promise.resolve(null); }
      return keptDo('readonly', function(s){ return s.get(key); }).then(function(x){ return x && x.by === me && keptBy() === me ? x : null; }).catch(function(){ return null; });
    },
    set: function(key, value){
      var me = keptBy();
      if (!me) return Promise.resolve();
      try { keptFor(me); localStorage.setItem(KEPT, me); } catch (e){ return Promise.resolve(); }
      return keptDo('readwrite', function(s){ return s.put({ by: me, at: Date.now(), value: value }, key); }).catch(function(e){ console.warn('[BOLD Lab] not kept in this browser', e); });
    },
    drop: function(){ keptFor(''); }
  };

  // The local test copy only (window.BOLD_TEST, set by a BOLD_TEST=1 build): Firestore and every
  // region's Functions in the emulators, before anything reads or calls.
  function testEmulators(a){
    if (testEmulators.done) return;
    testEmulators.done = true;
    try { firebase.firestore(a).useEmulator('127.0.0.1', 8080); } catch (e){ console.warn('[BOLD Test] Firestore emulator', e); }
    if (typeof a.functions !== 'function') return;
    var plain = a.functions, seen = {};
    a.functions = function(region){
      var f = plain.apply(a, arguments), k = region || '';
      if (!seen[k]) { seen[k] = true; try { f.useEmulator('127.0.0.1', 5001); } catch (e){} }
      return f;
    };
  }

  BOLD.getAuth = function(){
    if (auth) return auth;
    if (!BOLD.getApp()) return null;
    try {
      auth = firebase.auth();
      if (BOLD.useAuthEmulator) auth.useEmulator('http://localhost:9099', { disableWarnings: !!window.BOLD_TEST }); // test-mode.js shows the demo banner and account switcher.
    } catch (e){ auth = null; return null; }
    auth.onAuthStateChanged(function(user){
      current = user; authReady = true; skipConfirm = null;
      if (user) signingIn(false);
      var nextPhotoUid = user && user.uid || null;
      if (photoUid !== nextPhotoUid) { photoUid = nextPhotoUid; if (BOLD.photo) BOLD.photo.reset(); }
      try {
        if (user) localStorage.setItem('boldAuthHint', JSON.stringify({ n: user.displayName || '', e: user.email || '' }));
        else localStorage.removeItem('boldAuthHint');
      } catch (e){}
      listeners.slice().forEach(function(fn){ fn(user); });
      copyFor(user);
    });
    // Back from signing in: “Signing you in…” in place of the sign-in screen, which would show for a moment, as Firebase first
    // says nobody is signed in (bold.css .is-signing-in). Until it's done, has failed or was given up, 15 seconds at most.
    // Finishes a sign-in after Slack redirects back here (or linking an
    // account, BOLD.link); onAuthStateChanged above picks up the user, this
    // only surfaces errors from the round trip. A page can read the outcome
    // from BOLD.redirectResult.
    BOLD.redirectResult = auth.getRedirectResult();
    BOLD.redirectResult.then(function(r){ if (!r || !r.user) signingIn(false); }, function(){ signingIn(false); });
    BOLD.redirectResult.then(keepSid, function(){});
    BOLD.redirectResult.catch(function(err){
      console.error('[BOLD Lab] sign-in failed', err);
    });
    return auth;
  };

  // fn(user|null) on every auth-state change; replayed at once if already resolved.
  // Never fires if Firebase can't start — check BOLD.getAuth() for that.
  BOLD.onUser = function(fn){
    BOLD.getAuth();
    listeners.push(fn);
    if (authReady) fn(current);
  };

  // The days they've been on BOLD.OS (visits/{email}: days, London dates; once a day, from any page), so the morning's
  // letters go first to whoever comes most often (functions/bold-llm.js writeHomeLetters). Only the server reads it.
  BOLD.onUser(function(u){
    if (!u || !u.email) return;
    var day, key = 'boldVisit:' + u.email.toLowerCase();
    try { day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); } catch (e){ return; }
    try { if (localStorage.getItem(key) === day) return; } catch (e){}
    try {
      firebase.firestore(BOLD.getApp()).collection('visits').doc(u.email.toLowerCase())
        .set({ days: firebase.firestore.FieldValue.arrayUnion(day) }, { merge: true })
        .then(function(){ try { localStorage.setItem(key, day); } catch (e){} }, function(){});
    } catch (e){}
  });
  // When they were last here (seenAt), for what their next letter covers (since their last visit: functions/
  // home-letter.js sinceFor); at most every 5 minutes, and again when they come back to the tab.
  (function(){
    var email = null;
    function stamp(){
      if (!email || document.visibilityState === 'hidden') return;
      var key = 'boldSeen:' + email, now = Date.now();
      try { if (now - Number(localStorage.getItem(key) || 0) < 5 * 60000) return; localStorage.setItem(key, String(now)); } catch (e){}
      try {
        firebase.firestore(BOLD.getApp()).collection('visits').doc(email)
          .set({ seenAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true }).catch(function(){});
      } catch (e){}
    }
    BOLD.onUser(function(u){ email = u && u.email ? u.email.toLowerCase() : null; stamp(); });
    document.addEventListener('visibilitychange', stamp);
    setInterval(stamp, 5 * 60000 + 1000);
  })();

  // A sign-in under way, across the trip to Slack or Keycloak and back (BOLD.signIn sets it, this tab only).
  function signingIn(on){
    document.documentElement.classList.toggle('is-signing-in', on);
    if (!on) try { sessionStorage.removeItem('boldSigningIn'); } catch (e){}
  }
  try {
    if (Date.now() - Number(sessionStorage.getItem('boldSigningIn') || 0) < 10 * 60000) { signingIn(true); setTimeout(function(){ signingIn(false); }, 15000); }
  } catch (e){}

  // The last visit's { n: displayName, e: email }, or null — for painting before auth resolves.
  BOLD.authHint = function(){ return hint; };

  // Sign-in redirects the page to Slack and back rather than using a popup:
  // when Slack hands off to Google sign-in, Google's pages cut the popup off
  // from this page, which then reports it as closed (auth/popup-closed-by-user)
  // and drops the sign-in. Redirect sign-in needs the Firebase authDomain on
  // this same site. The helper lives at the origin's root, even for previews.
  // onError(err), if given, runs if sign-in fails before leaving the page.
  // The ways ticked in Settings › Sign-in (settings/signIn, functions/logins.js methodsOf): Slack, BOLD.OS native (the lab's Keycloak),
  // and Google and GitHub for whoever linked theirs. Each opens the same account. The first is the main button; native is, once
  // everyone's needed to have a password. Remembered in this browser, so the page is drawn right at once.
  var WAYS = { slack: ['oidc.slack', 'Slack'], native: ['oidc.keycloak', 'BOLD.OS native'], google: ['google.com', 'Google'], github: ['github.com', 'GitHub'] };
  var signInDoc = {};
  try { signInDoc = JSON.parse(localStorage.getItem('boldSignIn')) || {}; } catch (e){}
  // Pure: settings/signIn → the ways, in order: [{ id, name }].
  BOLD.signInWays = function(d, now){
    d = d || {};
    var m = d.methods || { slack: true }, native = !!d.ownLogin && ['both', 'keycloak'].indexOf(d.mode) >= 0, until = (d.setup && d.setup.until) || 0;
    var on = { native: native, slack: !!m.slack, google: !!m.google, github: !!m.github };
    var order = until && now >= until ? ['native', 'slack', 'google', 'github'] : ['slack', 'native', 'google', 'github'];
    var out = order.filter(function(k){ return on[k]; }).map(function(k){ return { id: WAYS[k][0], name: WAYS[k][1] }; });
    return out.length ? out : [{ id: WAYS.slack[0], name: WAYS.slack[1] }];
  };
  function signInWays(){ return BOLD.signInWays(signInDoc, Date.now()); }
  // The main way's name on every sign-in button, and the others below it (gate.njk, the home page).
  function nameSignIn(){
    var ways = signInWays();
    Array.prototype.forEach.call(document.querySelectorAll('.auth-signin'), function(b){ if (/^Sign in with (Slack|BOLD\.OS native|Google|GitHub)$/.test(b.textContent.trim())) b.textContent = 'Sign in with ' + ways[0].name; });
    Array.prototype.forEach.call(document.querySelectorAll('.gate-other'), function(box){
      box.hidden = ways.length < 2;
      box.innerHTML = esc(box.getAttribute('data-lead') || 'or with') + ' ' + ways.slice(1).map(function(w){ return '<button type="button" class="btn-text" data-way="' + w.id + '">' + w.name + '</button>'; }).join(' ');
    });
  }
  var signInAsked = false;
  function loadSignIn(){
    nameSignIn();
    if (signInAsked || !BOLD.getApp() || !firebase.firestore) return;
    signInAsked = true;
    firebase.firestore(BOLD.getApp()).collection('settings').doc('signIn').get().then(function(s){
      var d = (s.exists && s.data()) || {};
      signInDoc = { mode: d.mode, methods: d.methods, ownLogin: d.ownLogin, setup: d.setup };
      try { localStorage.setItem('boldSignIn', JSON.stringify(signInDoc)); } catch (e){}
      nameSignIn();
      // Forgotten passwords (the gate, the home page): through Slack, to choose a new one.
      var account = signInWays().some(function(w){ return w.id === 'oidc.keycloak'; }) ? d.ownLogin.account || '' : '';
      if (/^https:\/\//.test(account)) Array.prototype.forEach.call(document.querySelectorAll('.gate-forgot'), function(a){ a.href = BOLD.nativeStepUrl(account.replace(/\/account\/.*$/, ''), 'UPDATE_PASSWORD'); a.hidden = false; });
    }).catch(function(err){ console.warn('[BOLD Lab] reading how to sign in failed', err && err.code); });
  }
  BOLD.onUser(function(user){ if (!user) loadSignIn(); });
  // Pure: why a sign-in was refused, for the gate.
  BOLD.signInProblem = function(err){
    var said = String((err && err.message) || '');
    if (/isn’t linked/.test(said) || (err && /account-exists-with-different-credential$/.test(err.code || ''))) return 'That account isn’t linked to anyone in BOLD. Sign in another way, then link it on your profile.';
    return /join BOLD first/.test(said) ? 'You haven’t joined BOLD yet: ask to join below.'
      : /another organisation/.test(said) ? 'This Slack account belongs to another organisation.' : 'Couldn’t sign you in — try again.';
  };
  // way: one of them, by its id; without it, the main one.
  BOLD.signIn = function(onError, way){
    var a = BOLD.getAuth();
    if (!a) return;
    var id = signInWays().some(function(w){ return w.id === way; }) ? way : signInWays()[0].id;
    var provider = id === 'google.com' ? new firebase.auth.GoogleAuthProvider() : id === 'github.com' ? new firebase.auth.GithubAuthProvider() : new firebase.auth.OAuthProvider(id);
    if (id === 'google.com') provider.setCustomParameters({ prompt: 'select_account' });
    if (/^oidc/.test(id)) ['openid', 'profile', 'email'].forEach(function(x){ provider.addScope(x); });
    // BOLD's workspace (site.js slackTeam): Slack then signs a returning person straight in,
    // without asking for consent every time (Slack's Sign in with Slack: `team`; 2026-11-03).
    if (id === 'oidc.slack' && window.BOLD_SLACK_TEAM) provider.setCustomParameters({ team: window.BOLD_SLACK_TEAM });
    if (!isLocalDev) try { sessionStorage.setItem('boldSigningIn', String(Date.now())); } catch (e){}
    (isLocalDev ? a.signInWithPopup(provider).then(keepSid) : a.signInWithRedirect(provider)).catch(function(err){
      signingIn(false);
      console.error('[BOLD Lab] sign-in failed', err);
      if (typeof onError === 'function') onError(err);
    });
  };

  // Links another sign-in provider (e.g. GitHub) to the signed-in account: a
  // redirect, as sign-in is, except on localhost (a popup). Resolves with the
  // result after a popup; after a redirect, see BOLD.redirectResult.
  BOLD.link = function(provider){
    var a = BOLD.getAuth(), u = a && a.currentUser;
    if (!u) return Promise.reject(new Error('Not signed in.'));
    return isLocalDev ? u.linkWithPopup(provider) : u.linkWithRedirect(provider);
  };

  // Pure: the Keycloak session (its id, sid) a sign-in with the BOLD.OS native login opened, or ''.
  BOLD.sidOf = function(result){
    var c = result && result.credential;
    if (!c || c.providerId !== 'oidc.keycloak' || !c.idToken) return '';
    try { return String(JSON.parse(atob(c.idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sid || ''); } catch (e){ return ''; }
  };
  function keepSid(result){
    var sid = BOLD.sidOf(result);
    try { if (sid) localStorage.setItem('boldSid', sid); } catch (e){}
  }
  // Signs out of BOLD.OS, and of the BOLD.OS native login's session on this browser (the signOut function; functions/logins.js), so
  // nobody comes back in as you without signing in. Out of BOLD.OS whatever happens, after 4 seconds at most.
  BOLD.signOut = function(){
    var a = BOLD.getAuth(), u = a && a.currentUser;
    if (!a) return;
    var gone = false, sid = '';
    var out = function(){ if (gone) return; gone = true; try { localStorage.removeItem('boldSid'); } catch (e){} a.signOut(); };
    try { sid = localStorage.getItem('boldSid') || ''; } catch (e){}
    if (!u) return out();
    setTimeout(out, 4000);
    u.getIdTokenResult().then(function(t){
      var f = (t.claims && t.claims.firebase) || {};
      if (!sid && !(f.sign_in_attributes || {}).sid) return out();   // signed in with Slack: no such session
      withFunctions(function(){
        firebase.app().functions('europe-west2').httpsCallable('signOut')({ sid: sid }).catch(function(err){ console.warn('[BOLD Lab] ending the BOLD.OS native login’s session failed', err && err.code); }).then(out);
      });
    }).catch(out);
  };

  /* ---------- masthead ---------- */

  // Signed in: your name opens a menu (Profile; Sign out). Your requests are under Mine, site
  // settings have their own button (mountSettings). Signed out: Sign in with Slack.
  function renderAuthRegion(region, user){
    if (user) {
      // The shared profile photo (initials without one); your name heads its menu, with the email
      // you're signed in with under it (without a name, the email alone).
      var name = user.displayName || user.email || 'Signed in', who = esc(name);
      var initials = esc(name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(function(w){ return w[0].toUpperCase(); }).join(''));
      var face = '<span class="mast-avatar mast-initials">' + initials + '</span>';
      region.innerHTML =
        '<div class="mast-auth mast-menu-wrap">' +
          '<button class="mast-menu-btn" type="button" aria-haspopup="true" aria-expanded="false" aria-controls="mastMenu" aria-label="' + who + '’s menu" title="' + who + '">' + face + '</button>' +
          '<ul class="mast-menu" id="mastMenu" role="menu" hidden>' +
            '<li role="none" class="mast-menu-who">Signed in as <strong>' + who + '</strong>' +
              (user.displayName && user.email ? '<span class="mast-menu-email" title="' + esc(user.email) + '">' + esc(user.email) + '</span>' : '') + '</li>' +
            '<li role="none"><a role="menuitem" href="profile.html">Profile</a></li>' +
            // Your group, and changing it (#278): findable from every page.
            '<li role="none"><a role="menuitem" href="group-request.html" id="mastGroupItem">' + groupItemText() + '</a></li>' +
            '<li role="none"><button role="menuitem" type="button" id="mastSignOutBtn">Sign out</button></li>' +
          '</ul>' +
        '</div>';
      var btn = region.querySelector('.mast-menu-btn'), menu = region.querySelector('.mast-menu');
      var open = function(yes){ menu.hidden = !yes; btn.setAttribute('aria-expanded', String(yes)); };
      btn.addEventListener('click', function(e){ e.stopPropagation(); open(menu.hidden); });
      document.addEventListener('click', function(e){ if (!region.contains(e.target)) open(false); });
      document.addEventListener('focusin', function(e){ if (!region.contains(e.target)) open(false); });
      region.addEventListener('keydown', function(e){ if (e.key === 'Escape' && !menu.hidden) { open(false); btn.focus(); } });
      region.querySelector('#mastSignOutBtn').addEventListener('click', BOLD.signOut);
      // Painted at once from this browser's copy (also before sign-in resolves), else after one call.
      if (BOLD.photo) BOLD.photo.mountOwn(region.querySelector('.mast-avatar'), name).catch(function(){});
    } else {
      region.innerHTML = '<button class="auth-signin" type="button" id="mastSignInBtn">Sign in with ' + signInWays()[0].name + '</button>';
      region.querySelector('#mastSignInBtn').addEventListener('click', BOLD.signIn);
    }
  }

  // The account menu's link to group-request.html, naming the group you're in once it's known.
  function groupItemText(){
    var g = BOLD.myGroup && BOLD.myGroup();
    return 'Change your group' + (g && LEVEL_NAMES[g] ? ' <span class="mast-menu-note">(you’re ' + esc(LEVEL_NAMES[g]) + ')</span>' : '');
  }
  document.addEventListener('DOMContentLoaded', function(){
    BOLD.onAccess(function(){ var a = document.getElementById('mastGroupItem'); if (a) a.innerHTML = groupItemText(); });
  });

  // A page's action for the branch you're on, beside Back to main (pages/guide.js: Rebase on
  // main, on your own proposal when main has moved on): { label, go } or null.
  var branchAction = null;
  BOLD.setBranchAction = function(a){
    if ((a && a.label) === (branchAction && branchAction.label)) { branchAction = a; return; }
    branchAction = a; previewBar();
  };
  // While on a branch or viewing as a group (access.viewAs): a bar saying so, to go back.
  function branchLabel(b){ return b ? (b.draft ? 'draft ' : '') + (b.num ? '#' + b.num + ' ' : '') + (b.title || 'a proposed change') : 'Main'; }
  function previewBar(){
    var bar = document.getElementById('viewAsBar'), g = access && access.viewAs;
    if (!g && !branch) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'viewAsBar'; bar.className = 'viewas-bar'; bar.setAttribute('role', 'status');
      document.body.appendChild(bar);
    }
    bar.innerHTML = (branch ? '<span class="vb-part"><span class="vb-text">On ' + esc(branchLabel(branch)) + '</span>' +
        (branch.url && pageOf(branch.url) !== (location.pathname.split('/').pop() || 'index.html') + location.search ? ' <a href="' + esc(pageOf(branch.url)) + '">Its page</a>' : '') +
        (branchAction ? ' <button type="button" data-vb="action">' + esc(branchAction.label) + '</button>' : '') +
        ' <button type="button" data-vb="branch">Back to main</button></span>' : '') +
      (g ? '<span class="vb-part">Viewing as ' + esc(LEVEL_NAMES[g] || g) + ' <button type="button" data-vb="as">Stop</button></span>' : '');
    bar.onclick = function(e){
      var b = e.target.closest('[data-vb]');
      if (!b) return;
      var what = b.getAttribute('data-vb');
      if (what === 'action') { if (branchAction) branchAction.go(); return; }
      if (what === 'as') BOLD.setViewAs(null); else BOLD.setBranch(null);
    };
  }

  // The open proposals, for the Version pill (`branches`, kept ten minutes in this tab, a minute on a branch), and the
  // branch you're on brought up to date from them: gone (accepted, declined or withdrawn
  // meanwhile), you're back on main.
  var branchList = null, branchError = false, branchLoading = false, branchesLater = 0;
  function loadBranches(){
    if (branchLoading || !access || !access.e) return;
    try {
      var c = JSON.parse(sessionStorage.getItem('boldBranches') || 'null');
      var fresh = c && c.e === access.e && c.as === (viewAs || '') && Date.now() - c.t < (branch ? 60000 : 10 * 60000);
      // Not without the branch you're on (one proposed since): asked again.
      if (fresh && (!branch || c.list.some(function(b){ return b.ref === branch.ref; }))) { gotBranches(c.list); return; }
    } catch (e){}
    branchLoading = true;
    withFunctions(function(){
      firebase.app().functions('europe-west2').httpsCallable('branches')().then(function(r){
        var list = (r.data && r.data.branches) || [];
        try { sessionStorage.setItem('boldBranches', JSON.stringify({ e: access.e, as: viewAs || '', t: Date.now(), list: list })); } catch (e){}
        branchLoading = false; gotBranches(list);
      }).catch(function(err){ console.error('[BOLD Lab] loading the open proposals failed', err); branchLoading = false; branchError = true; drawAccess(); });
    });
  }
  function gotBranches(list){
    branchList = list; branchError = false;
    if (branch) {
      var now = list.filter(function(b){ return b.ref === branch.ref; })[0];
      if (!now) { BOLD.setBranch(null); return; }
      // Its table changed (or first known, from a link): the page is drawn again with it.
      if (JSON.stringify(now.pages || null) !== JSON.stringify(branch.pages || null)) { BOLD.setBranch(now); return; }
      BOLD.setBranch(now, { quiet: true, known: true });
      return;
    }
    drawAccess(); previewBar();
  }

  // A link that opens a page's form (letters.html#ask, from the + menu): true once, when the
  // page's #hash is it, which is then replaced by `keep` (a tab) or nothing.
  BOLD.takeLinkAction = function(hash, keep){
    if (location.hash !== '#' + hash) return false;
    try { history.replaceState(null, '', location.pathname + location.search + (keep || '')); } catch (e){ location.hash = keep || ''; }
    return true;
  };

  // The masthead's + menu, as GitHub's: everything one can start on the site, each greyed out
  // with the reason where the viewer can't. `can` gives '' or the reason.
  var pi = function(){ return BOLD.isFullWrite() ? '' : 'Only PIs and admins can do this'; };
  var may = function(area, what){ return function(){ return BOLD.can(area, what) ? '' : BOLD.cannotReason(area, what); }; };
  var CREATE = [
    { head: 'New' },
    { label: 'Open problem', href: 'problem-new.html', can: may('problem-bank', 'edit') },
    { label: 'Project', href: 'projects-register.html', can: may('projects', 'edit') },
    { label: 'Moonshot', href: 'projects-register.html#level=moonshot', can: may('projects', 'edit') },
    { label: 'Northstar', href: 'projects-register.html#level=northstar', can: may('projects', 'edit') },
    { label: 'Meeting', href: 'meeting-new.html', can: may('calendar', 'view') },
    // What's added to a list (collections.js).
    { lists: true },
    // BOLD-exec's reusable texts (text-library.html): its sidebar link is written in in
    // textLibraryNav, so the menu of this file needs no row in site.js's nav.
    { label: 'Text library', href: 'text-library.html#new', can: may('text-library', 'edit') },
    // Skills and tools are both for agents (MCP): side by side, named so.
    { label: 'Agent skill', href: 'skill.html?new', can: pi },
    { label: 'Agent tool', href: 'tool.html?new', can: may('tools', 'edit') },
    { label: 'Partnership', href: 'partnerships.html#new', can: may('partnerships', 'edit') },
    { head: 'Ask or offer' },
    // #278: people moved to a lower group couldn't find how to ask for theirs back.
    { label: 'Change your group', href: 'group-request.html', can: function(){ return BOLD.myGroup() === 'exec' ? 'You’re in BOLD-exec, the top group' : ''; } },
    { label: 'Ask for a letter', href: 'letters.html#ask', can: may('service-desk', 'edit') },
    { label: 'Offer an introduction', href: 'introductions.html#offer', can: may('service-desk', 'edit') },
    { label: 'Request coding agent access', href: 'coding-agents.html#ask', can: may('service-desk', 'edit') },
    { label: 'A paper for internal review', href: 'audit-board.html', can: function(){
      if (!BOLD.can('ml-cycle', 'view')) return BOLD.cannotReason('ml-cycle', 'view');
      return BOLD.can('ml-cycle', 'edit') || BOLD.can('projects', 'edit') ? '' : 'Requires editing access to Internal Review or Projects';
    } },
  ];
  CREATE = [].concat.apply([], CREATE.map(function(c){
    return !c.lists ? [c] : BoldCollections.all.map(function(d){ var one = d.createLabel || d.one; return { label: one.charAt(0).toUpperCase() + one.slice(1), href: d.add, can: may(d.area, 'edit') }; });
  }));
  var ICON_PLUS = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>';
  var ICON_DOWN = '<svg viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5"/></svg>';
  var ICON_BELL = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M4 11V7a4 4 0 0 1 8 0v4l1.2 1.5H2.8z"/><path d="M6.5 14a1.6 1.6 0 0 0 3 0"/></svg>';
  function mountCreate(){
    var box = document.getElementById('mastCreate');
    if (!box) return;
    box.innerHTML = '<button type="button" class="mast-btn mast-btn-wide" aria-haspopup="true" aria-expanded="false" aria-controls="createMenu" title="Create new…" aria-label="Create new…">' + ICON_PLUS + ICON_DOWN + '</button>' +
      '<ul class="mast-menu mast-create-menu" id="createMenu" role="menu" hidden></ul>';
    // Notifications (notifications.html), as GitHub's inbox: the number is what's waiting on you
    // (myRequests' forYou, kept a few minutes in the tab, sessionStorage, so a page isn't a call)
    // and what's unread in the Inbox (followed live, up to 100), together (2026-11-06; there was a dot for unread).
    var bell = document.getElementById('mastBell');
    if (bell) {
      bell.innerHTML = '<a class="mast-btn mast-bell-btn" href="notifications.html" title="Notifications" aria-label="Notifications">' + ICON_BELL + '<span class="mast-count" hidden></span></a>';
      var countEl = bell.querySelector('.mast-count'), link = bell.querySelector('a');
      var todo = 0, unread = 0, unreadUnsub = null, heard = false;
      var drawBell = function(){
        var n = todo + unread;
        countEl.hidden = !n; countEl.textContent = n > 99 ? '99+' : String(n);
        var t = [todo ? todo + ' waiting on you' : '', unread ? (unread >= 100 ? '100+' : unread) + ' unread' : ''].filter(Boolean).join(', ');
        t = t ? 'Notifications: ' + t : 'Notifications';
        link.title = t; link.setAttribute('aria-label', t);
        // For the masthead's cat (eggs.js) and the home page's Notifications (pages/index.js): the count, whether it's
        // known yet (the inbox heard from), and its two parts.
        BOLD.bell = { n: n, ready: heard, todo: todo, unread: unread };
        try { document.dispatchEvent(new CustomEvent('bold:bell', { detail: BOLD.bell })); } catch (e){}
      };
      BOLD.setTodoCount = function(n){
        n = Number(n) || 0;
        try { sessionStorage.setItem('boldTodo', JSON.stringify({ n: n, t: Date.now() })); } catch (e){}
        todo = n; drawBell();
      };
      var setUnread = function(n){ unread = Number(n) || 0; drawBell(); };
      BOLD.onUser(function(user){
        if (unreadUnsub) { unreadUnsub(); unreadUnsub = null; }
        heard = false;
        if (!user) { BOLD.setTodoCount(0); setUnread(0); return; }
        if (firebase.firestore && user.email) {
          try {
            unreadUnsub = firebase.firestore(BOLD.getApp()).collection('notifications')
              .where('to', '==', String(user.email).toLowerCase()).where('read', '==', false).limit(100)
              .onSnapshot(function(s){ heard = true; setUnread(s.size); }, function(err){ console.warn('[BOLD Lab] checking for unread notifications failed', err); });
          } catch (e){}
        }
        var c = null;
        try { c = JSON.parse(sessionStorage.getItem('boldTodo') || 'null'); } catch (e){}
        if (c) BOLD.setTodoCount(c.n);
        if (c && Date.now() - c.t < 3 * 60 * 1000) return;
        if (/notifications\.html$/.test(location.pathname) || !firebase.functions) return;   // the page asks, and sets it
        firebase.app().functions('europe-west2').httpsCallable('myRequests')({ count: true }).then(function(r){ var n = (r.data || {}).forYou; BOLD.setTodoCount(Array.isArray(n) ? n.length : n); })
          .catch(function(err){ console.warn('[BOLD Lab] counting what waits on you failed', err); });
      });
    }
    var btn = box.querySelector('.mast-btn'), menu = box.querySelector('.mast-create-menu');
    var draw = function(){
      menu.innerHTML = CREATE.map(function(c){
        if (c.head) return '<li role="none" class="mast-menu-head">' + esc(c.head) + '</li>';
        var why = c.can();
        return '<li role="none">' + (why ? '<span role="menuitem" class="is-off" aria-disabled="true" title="' + esc(why) + '">' + esc(c.label) + '</span>'
          : '<a role="menuitem" href="' + esc(c.href) + '">' + esc(c.label) + '</a>') + '</li>';
      }).join('');
    };
    var open = function(yes){ if (yes) draw(); menu.hidden = !yes; btn.setAttribute('aria-expanded', String(yes)); };
    btn.addEventListener('click', function(e){ e.stopPropagation(); open(menu.hidden); });
    document.addEventListener('click', function(e){ if (!box.contains(e.target)) open(false); });
    document.addEventListener('focusin', function(e){ if (!box.contains(e.target)) open(false); });
    box.addEventListener('keydown', function(e){ if (e.key === 'Escape' && !menu.hidden) { open(false); btn.focus(); } });
    // Signed in only, at once from the last sign-in, as the search.
    var show = function(on){ box.hidden = !on; if (bell) bell.hidden = !on; };
    show(!!hint);
    BOLD.onUser(function(user){ show(!!user); });
  }

  // Yours (as GitHub's "Your repositories"): links to the pages that list what's yours,
  // filtered to you (projects.html#mine, events.html#mine), and your own pages.
  var ICON_MINE = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M8 2 14 5 8 8 2 5z"/><path d="M2 8l6 3 6-3"/><path d="M2 11l6 3 6-3"/></svg>';
  var MINE = [
    { label: 'My projects', href: 'projects.html#mine', area: 'projects' },
    { label: 'My events', href: 'events.html#mine', area: 'events' },
    { sep: true },
    { label: 'My notifications', href: 'notifications.html', area: 'profile' },
    { label: 'My letters', href: 'letters.html', area: 'service-desk' },
    { label: 'My introductions', href: 'introductions.html', area: 'service-desk' },
  ];
  function mountMine(){
    var box = document.getElementById('mastMine');
    if (!box) return;
    box.innerHTML = '<button type="button" class="mast-btn" aria-haspopup="true" aria-expanded="false" aria-controls="mineMenu" title="Mine" aria-label="Mine">' + ICON_MINE + '</button>' +
      '<ul class="mast-menu mast-mine-menu" id="mineMenu" role="menu" hidden></ul>';
    var btn = box.querySelector('.mast-btn'), menu = box.querySelector('.mast-mine-menu');
    var draw = function(){
      menu.innerHTML = MINE.map(function(c){
        if (c.sep) return '<li role="separator" class="mast-menu-sep"></li>';
        var why = c.area && BOLD.can && !BOLD.can(c.area, 'view') ? BOLD.cannotReason(c.area, 'view') : '';
        return '<li role="none">' + (why ? '<span role="menuitem" class="is-off" aria-disabled="true" title="' + esc(why) + '">' + esc(c.label) + '</span>'
          : '<a role="menuitem" href="' + esc(c.href) + '">' + esc(c.label) + '</a>') + '</li>';
      }).join('');
    };
    var open = function(yes){ if (yes) draw(); menu.hidden = !yes; btn.setAttribute('aria-expanded', String(yes)); };
    btn.addEventListener('click', function(e){ e.stopPropagation(); open(menu.hidden); });
    document.addEventListener('click', function(e){ if (!box.contains(e.target)) open(false); });
    document.addEventListener('focusin', function(e){ if (!box.contains(e.target)) open(false); });
    box.addEventListener('keydown', function(e){ if (e.key === 'Escape' && !menu.hidden) { open(false); btn.focus(); } });
    // Already on the page a link goes to: following it applies the filter there.
    menu.addEventListener('click', function(e){
      var a = e.target.closest && e.target.closest('a'); if (!a) return;
      var u = new URL(a.href, location.href);
      if (u.pathname === location.pathname && u.hash) { e.preventDefault(); open(false); location.hash = u.hash; location.reload(); }
    });
    box.hidden = !hint;
    BOLD.onUser(function(user){ box.hidden = !user; if (!user) open(false); });
  }

  // Site settings (settings.html, 2026-11-04): a gear between Mine and the notifications, for everyone
  // signed in; PIs and admins open it, everyone else sees it greyed out with why.
  var ICON_SETTINGS = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  function mountSettings(){
    var box = document.getElementById('mastSettings');
    if (!box) return;
    var draw = function(){
      var full = BOLD.isFullWrite(), here = /(^|\/)settings\.html$/.test(location.pathname);
      box.innerHTML = full
        ? '<a class="mast-btn" href="settings.html" title="Site settings" aria-label="Site settings"' + (here ? ' aria-current="page"' : '') + '>' + ICON_SETTINGS + '</a>'
        : '<button type="button" class="mast-btn" disabled title="Site settings are for PIs and admins" aria-label="Site settings, for PIs and admins">' + ICON_SETTINGS + '</button>';
    };
    draw();
    box.hidden = !hint;
    BOLD.onUser(function(user){ box.hidden = !user; });
    BOLD.onAccess(draw);
  }

  // Profile > Settings chooses how everyone’s portraits look in this browser, independently of the theme.
  BOLD.getPhotoStyle = function(){
    return document.documentElement.getAttribute('data-photo-style') === 'original' ? 'original' : 'greyscale';
  };
  function applyPhotoStyle(style){
    var root = document.documentElement;
    if (style === 'original') root.setAttribute('data-photo-style', 'original'); else root.removeAttribute('data-photo-style');
    document.dispatchEvent(new Event('bold:photostyle'));
  }
  BOLD.setPhotoStyle = function(style){
    style = style === 'original' ? 'original' : 'greyscale';
    try { localStorage.setItem('boldPhotoStyle', style); } catch (e){}
    applyPhotoStyle(style);
  };
  window.addEventListener('storage', function(e){
    if (e.key === 'boldPhotoStyle' || e.key === null) applyPhotoStyle(e.newValue);
  });

  // The theme: the masthead's sun/moon button shows the one in use, and opens a menu choosing Light, Dark
  // or Auto (light from sunrise to sunset in London, dark otherwise: sun.js, inlined in base.njk). The choice is
  // kept in localStorage (boldTheme: light, dark, auto, or the lamp) and applied before the page paints by the
  // line at the top of base.njk; Auto changes over at sunrise and sunset on an open page; other tabs follow.
  var THEMES = [['light', 'Light'], ['dark', 'Dark'], ['auto', 'Auto']];
  function mountTheme(){
    var btn = document.getElementById('themeToggle'), root = document.documentElement;
    if (!btn) return;
    var box = btn.parentNode, menu = document.getElementById('themeMenu'), timer = null;
    var stored = function(){ try { return localStorage.getItem('boldTheme') || 'light'; } catch (e){ return 'light'; } };
    var mode = stored();
    var show = function(){
      var t = root.getAttribute('data-theme'), dark = t === 'dark';
      btn.title = t === 'lamp' ? 'Paper under a lamp. Choose a theme to go back.' :
        'Theme: ' + (mode === 'auto' ? 'Auto (' + (dark ? 'dark, the sun is down' : 'light, the sun is up') + ')' : dark ? 'Dark' : 'Light');
    };
    // Applies the choice (and, for Auto, sets a timer to the next sunrise or sunset).
    var apply = function(){
      clearTimeout(timer); timer = null;
      var t = mode;
      if (mode === 'auto') {
        var now = Date.now();
        t = window.boldSunDark && window.boldSunDark(now) ? 'dark' : 'light';
        if (window.boldSunNext) timer = setTimeout(apply, Math.min(window.boldSunNext(now) - now + 1000, 864e5));
      }
      if (t === 'dark' || t === 'lamp') root.setAttribute('data-theme', t); else root.removeAttribute('data-theme');
      show();
    };
    var choose = function(m){ mode = m; try { localStorage.setItem('boldTheme', m); } catch (e){} apply(); };
    var draw = function(){
      menu.innerHTML = '<li role="none" class="mast-menu-head">Theme</li>' + THEMES.map(function(o){
        var on = mode === o[0];
        return '<li role="none"><button type="button" role="menuitemradio" aria-checked="' + on + '" class="mast-theme-opt" data-theme-mode="' + o[0] + '">' +
          '<span class="mt-tick" aria-hidden="true">' + (on ? '✓' : '') + '</span><span>' + esc(o[1]) +
          (o[0] === 'auto' ? '<span class="mt-note">Light at dawn, dark at dusk</span>' : '') + '</span></button></li>';
      }).join('');
    };
    var open = function(yes){ if (yes) draw(); menu.hidden = !yes; btn.setAttribute('aria-expanded', String(yes)); };
    apply();
    var clicks = [];
    btn.addEventListener('click', function(e){
      e.stopPropagation();
      clicks = clicks.filter(function(t){ return e.timeStamp - t < 4000; }).concat(e.timeStamp);
      if (clicks.length >= 10) {   // easter egg (eggs.js): paper under a lamp, kept until a theme is chosen
        clicks = []; open(false); choose('lamp');
        return;
      }
      open(menu.hidden);
    });
    menu.addEventListener('click', function(e){
      var o = e.target.closest && e.target.closest('[data-theme-mode]');
      if (!o) return;
      choose(o.getAttribute('data-theme-mode')); open(false); btn.focus();
    });
    document.addEventListener('click', function(e){ if (!box.contains(e.target)) open(false); });
    document.addEventListener('focusin', function(e){ if (!box.contains(e.target)) open(false); });
    box.addEventListener('keydown', function(e){ if (e.key === 'Escape' && !menu.hidden) { open(false); btn.focus(); } });
    // A laptop asleep past sunset: check again when the page is looked at.
    document.addEventListener('visibilitychange', function(){ if (!document.hidden && mode === 'auto') apply(); });
    window.addEventListener('storage', function(e){ if (e.key !== 'boldTheme') return; mode = e.newValue || 'light'; apply(); if (!menu.hidden) draw(); });
  }

  // Called right after the masthead markup.
  BOLD.mountMasthead = function(){
    mountTheme();
    mountCreate();
    mountMine();
    mountSettings();
    var region = document.getElementById('authRegion');
    // Paint the last visit's name at once; auth stays authoritative.
    if (hint) renderAuthRegion(region, { displayName: hint.n, email: hint.e });
    BOLD.onUser(function(user){ renderAuthRegion(region, user); });
    BOLD.onAccess(function(a){
      previewBar();
      // The open branches: for the one you're on, and the branch button's dot.
      // Once the page has settled, unless you're on one.
      if (branchList || !a || !a.e) return;
      if (branch) loadBranches(); else if (!branchesLater) branchesLater = setTimeout(loadBranches, 3000);
    });
    measureMasthead();
    alignSearch();
  };

  // The masthead stays on screen: its height (two rows on a phone, none while hidden) as --mast-h, for
  // what sticks or scrolls to under it (bold.css).
  function measureMasthead(){
    var mast = document.getElementById('masthead');
    if (!mast || !window.ResizeObserver) return;
    new ResizeObserver(function(){ document.documentElement.style.setProperty('--mast-h', mast.offsetHeight + 'px'); }).observe(mast);
  }

  // The masthead's search starts where the page's content does (its first block's text, after
  // its padding), wherever the sidebar and the window put it; kept so as they change. Where
  // that would run into the wordmark (a narrow window), it stays at the right, in the flow.
  function alignSearch(){
    var mast = document.getElementById('masthead'), box = mast && mast.querySelector('.mast-search');
    if (!box) return;
    var place = function(){
      // The page's first block: its hero, main or (the project page) detail. A page without
      // one (the home page, centred) gets where a hero would start: the --content-max column,
      // centred in what the sidebar leaves, inside its --gutter. So it's in one place everywhere.
      var main = document.querySelector('.shell-main'), first = main && main.querySelector('.hero, main, .detail');
      var brand = mast.querySelector('.masthead-brand');
      var mainBox = main && main.getBoundingClientRect();
      if (!brand || !mainBox || !mainBox.width) { mast.classList.remove('is-search-left'); return; }
      var left;
      if (first && first.getBoundingClientRect().width) left = first.getBoundingClientRect().left + parseFloat(getComputedStyle(first).paddingLeft);
      else {
        var side = document.getElementById('sidebar'), sb = side && !side.hidden && side.getBoundingClientRect();
        var from = Math.max(mainBox.left, sb && sb.width ? sb.right : 0), width = mainBox.right - from;
        var cs = getComputedStyle(main), gutter = parseFloat(cs.getPropertyValue('--gutter')) || Math.min(48, Math.max(20, innerWidth * .04));
        var max = parseFloat(cs.getPropertyValue('--content-max')) || 900;
        left = from + Math.max(0, (width - max) / 2) + gutter;
      }
      left -= mast.getBoundingClientRect().left;
      var fits = left > brand.getBoundingClientRect().right - mast.getBoundingClientRect().left + 24;
      mast.classList.toggle('is-search-left', fits);
      mast.style.setProperty('--search-left', left + 'px');
    };
    var later = function(){ requestAnimationFrame(place); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', later); else later();
    window.addEventListener('load', later);
    window.addEventListener('resize', later);
    // The sidebar opening, closing or sliding, and the page drawing its content.
    if (window.ResizeObserver) { var ro = new ResizeObserver(later); document.addEventListener('DOMContentLoaded', function(){ var m = document.querySelector('.shell-main'); if (m) ro.observe(m); }); }
    document.addEventListener('transitionend', function(e){ if (e.target.classList && e.target.classList.contains('sidebar')) later(); });
  }

  /* ---------- who can see what ---------- */

  // The BOLDiquette's Who can see what (settings/access, functions/access.js): for each
  // page (area), the lowest group of Who is BOLD that may view it, edit on it and propose
  // changes on it. The viewer's group is their members/{email} `category` (PAN-BOLD
  // without one; getMyAccess, where the page has functions, also counts PIs and admins
  // as BOLD-exec). The rules enforce it; this only decides what the page shows.
  // Everyone is everyone signed in, the same as PAN-BOLD; not signed in ('out') is below every level.
  var LEVELS = ['everyone', 'pan', 'associate', 'internal', 'staff', 'exec', 'none'];
  var RANKS = { out: 0, everyone: 1, pan: 1, associate: 2, internal: 3, staff: 4, exec: 5, none: 6 };
  var LEVEL_NAMES = { out: 'not signed in', everyone: 'Everyone', pan: 'PAN-BOLD', associate: 'BOLD-associate', internal: 'BOLD-internal', staff: 'BOLD-staff', exec: 'BOLD-exec', none: 'nobody' };
  function rankOf(level){ return level in RANKS ? RANKS[level] : 3; }
  var access = null, accessListeners = [];
  // The last visit's, for the first paint (same person only).
  try {
    var seen = JSON.parse(localStorage.getItem('boldAccess') || 'null');
    if (seen && hint && seen.e === hint.e && (seen.viewAs || null) === viewAs) access = seen;
  } catch (e){}
  // Read this visit (the table and their group from the database), not the last visit's copy:
  // what pages check before showing a copy they saved under other access (BOLD.accessSig).
  var freshAccess = false, freshListeners = [];
  function setAccess(a){
    access = a;
    if (!freshAccess) { freshAccess = true; var f = freshListeners; freshListeners = []; f.forEach(function(fn){ fn(a); }); }
    try { if (a.e) localStorage.setItem('boldAccess', JSON.stringify(a)); else localStorage.removeItem('boldAccess'); } catch (e){}
    accessListeners.slice().forEach(function(fn){ fn(a); });
  }
  // Pages where every change is a proposal someone reviews (functions/access.js REVIEWED).
  var REVIEWED = ['boldiquette', 'guides', 'skills', 'tools', 'get-started'].concat(BoldCollections.all.filter(function(d){ return d.own; }).map(function(d){ return d.area; }));
  // A page that keeps another's row until the table has its own (functions/access.js INHERITS).
  var INHERITS = { 'problem-bank': 'projects', clusters: 'gpu-servers' };
  // A page's level for `what`: view, or edit (propose is edit).
  // PAN-BOLD is Everyone (everyone signed in): one level.
  function levelFor(area, what){
    // On a branch that changes Who can see what: the table it would make.
    var pages = (branch && branch.pages) || (access && access.pages);
    var p = (pages && pages[area]) || {}, q = (pages && INHERITS[area] && pages[INHERITS[area]]) || {};
    var l = (what === 'view' ? p.view || q.view : p.edit || q.edit) || 'internal';
    return l === 'pan' ? 'everyone' : l;
  }
  // Whether the viewer may view | edit | propose on `area` (a page key: projects, …); list:
  // view or edit (on Projects, Edit without View sees the titles and joins; functions/access.js).
  BOLD.can = function(area, what){
    if (!access) return false;
    if (what === 'list') return BOLD.can(area, 'view') || BOLD.can(area, 'edit');
    // Projects' titles: everyone signed in (getAllProjects; below View and Edit they ask to join).
    if (what === 'titles') return area === 'projects' ? !!access.e : BOLD.can(area, 'list');
    var level = levelFor(area, what || 'view');
    return level !== 'none' && rankOf(access.group) >= rankOf(level);
  };
  // Why not, for a disabled control's tooltip.
  BOLD.cannotReason = function(area, what){
    var level = levelFor(area, what || 'view');
    return level === 'none' ? 'Nobody can do this here.' : 'For ' + LEVEL_NAMES[level] + ' and above (BOLDiquette › Who can do what).';
  };
  // Who may view | edit `area`, in words: "BOLD-associate and above" (a conversation's Who can read it).
  BOLD.whoCan = function(area, what){
    var level = levelFor(area, what || 'view');
    return level === 'none' ? 'nobody' : level === 'everyone' ? 'everyone signed in' : LEVEL_NAMES[level] + ' and above';
  };
  BOLD.myGroup = function(){ return access ? access.group : null; };
  // The viewer's timezone: their Slack profile's (getMyAccess; people/{slackId}.tz), London until it's known or
  // without one. Meeting times are shown in it (meetingTextLocal, project-fields.js); a page that shows them
  // draws again on BOLD.onTimeZone.
  BOLD.timeZone = function(){ return (access && access.tz) || 'Europe/London'; };
  // fn(tz) when the viewer's timezone turns out not to be the one the page was drawn with (the last visit's, or
  // London): a page showing meeting times draws again.
  var tzDrawn = BOLD.timeZone(), tzListeners = [];
  BOLD.onTimeZone = function(fn){ tzListeners.push(fn); };
  accessListeners.push(function(){
    var tz = BOLD.timeZone();
    if (tz === tzDrawn) return;
    tzDrawn = tz;
    tzListeners.slice().forEach(function(fn){ try { fn(tz); } catch (e){} });
  });
  // The event and series levels (`visibleTo`) the viewer sees: from 'public' (anyone, even signed out)
  // up to their group's (firestore.rules visibleLevels; functions/access.js). Lists query with them.
  var VIS = ['public', 'everyone', 'associate', 'internal', 'staff', 'exec'];
  BOLD.visibleLevels = function(){
    var g = !access || !access.e ? 'out' : access.fullWrite ? 'exec' : access.group;
    var r = { out: 0, everyone: 1, pan: 1, associate: 2, internal: 3, staff: 4, exec: 5 }[g] || 0;
    // Events open to Everyone (the table headed Page | Edit): everyone signed in sees every event.
    if (r > 0 && ((access.pages || {}).events || {}).view === 'everyone') r = 5;
    return VIS.slice(0, r + 1);
  };
  // fn(access) once known and on every change; replayed at once if known.
  BOLD.onAccess = function(fn){ accessListeners.push(fn); if (access) fn(access); };
  // The masthead's word beside BOLD.OS: the viewer's group (Exec, Staff, Internal, Associate; PIs and
  // admins Exec, or the group they view as), nothing for PAN-BOLD or signed out; in the group's colour.
  var GROUP_WORD = { exec: 'Exec', staff: 'Staff', internal: 'Internal', associate: 'Associate' };
  BOLD.onAccess(function(a){
    var el = document.querySelector('.masthead-sub');
    if (!el) return;
    var g = !a || !a.e ? '' : a.viewAs ? a.viewAs : a.fullWrite ? 'exec' : a.group;
    el.textContent = GROUP_WORD[g] || '';
    el.hidden = !GROUP_WORD[g];
    // In its group's colour, as on People (.pp-<group>, bold.css).
    el.className = 'masthead-sub' + (GROUP_WORD[g] ? ' pp-' + g : '');
  });
  // fn(access) once, when this visit has read it (not the last visit's copy).
  BOLD.onFreshAccess = function(fn){ if (freshAccess) fn(access); else freshListeners.push(fn); };
  // What a page's saved copy depends on: who, their group, PI or admin, and `area`'s levels. A copy
  // saved under another one isn't shown (a change of group, or of Who can see what, 2026-11-02).
  BOLD.accessSig = function(area){
    if (!access) return '';
    var p = ((access.pages || {})[area]) || {};
    return [access.e, access.group, access.fullWrite ? 1 : 0, p.view || '', p.edit || ''].join('|');
  };
  function loadAccess(user){
    if (!firebase.firestore) return;
    var db = firebase.firestore(BOLD.getApp());
    var table = !user ? null : db.collection('settings').doc('access').get().then(function(s){ return (s.exists && s.data().pages) || {}; }).catch(function(){ return {}; });
    if (!user) { setAccess({ e: '', group: 'out', pages: {} }); return; }
    var mine = db.collection('members').doc(String(user.email || '').toLowerCase()).get().then(function(s){
      var c = s.exists && s.data().category;
      return ['exec', 'staff', 'internal', 'associate', 'pan'].indexOf(c) >= 0 ? c : 'pan';
    }).catch(function(){ return 'pan'; });
    Promise.all([table, mine]).then(function(r){
      var known = access && access.e === (user.email || '') ? access : null;
      // Viewing as a group: the server says which (getMyAccess), not the member record.
      if (!viewAs) setAccess({ e: user.email || '', group: known && known.fullWrite ? 'exec' : r[1], pages: r[0], fullWrite: !!(known && known.fullWrite), tz: (known && known.tz) || '' });
      // PIs and admins count as BOLD-exec and change who can see what, which only the server knows.
      withFunctions(function(){
        firebase.app().functions('europe-west2').httpsCallable('getMyAccess')().then(function(x){
          var d = x.data || {};
          // Asked to view as a group but not a PI or admin: the server ignored it, and so do we.
          if (viewAs && !d.viewAs) { viewAs = null; try { sessionStorage.removeItem('boldViewAs'); } catch (e){} }
          setAccess(Object.assign({ e: user.email || '', group: d.group || r[1], pages: d.pages || r[0], fullWrite: !!d.fullWrite, tz: d.tz || '' }, d.viewAs ? { viewAs: d.viewAs } : {}));
          if (!d.viewAs) copyAccess(access);
          if (!d.viewAs) groupChanged(user.email || '', d.group || r[1]);
        }).catch(function(){});
      });
    });
  }
  // Keycloak's page for one step of BOLD.OS native (UPDATE_PASSWORD, webauthn-register-passwordless), signing them in with Slack
  // first if need be; it comes back to native.html. realm: its address. It brings a sign-in code nobody uses.
  BOLD.nativeStepUrl = function(realm, action){
    var q = { client_id: 'bold-os', redirect_uri: new URL('native.html', location.href).href, response_type: 'code', scope: 'openid', kc_idp_hint: 'slack', kc_action: action };
    return realm + '/protocol/openid-connect/auth?' + Object.keys(q).map(function(k){ return k + '=' + encodeURIComponent(q[k]); }).join('&');
  };
  // BOLD.OS native (Settings › Sign-in; native.html): once everyone's asked to set it up, whoever has no password is taken
  // there as they open a page, and can put it off a day at a time until the last day. Remembered in this browser, per person.
  // Anything that can't be checked, the sign-in server down included, sends nobody.
  BOLD.onUser(function(user){
    if (!user || !user.email || isLocalDev || /\/(native|join|settings)\.html$/.test(location.pathname)) return;
    if (!(user.providerData || []).some(function(p){ return p && p.providerId === 'oidc.keycloak'; })) return;
    var k = 'boldNative:' + user.email.toLowerCase(), was = '';
    try { was = localStorage.getItem(k) || ''; } catch (e){ return; }
    if (was === 'done' || Number(was) > Date.now()) return;
    firebase.firestore(BOLD.getApp()).collection('settings').doc('signIn').get().then(function(s){
      var d = s.data() || {};
      if (!d.setup || !d.ownLogin || ['both', 'keycloak'].indexOf(d.mode) < 0) return;
      withFunctions(function(){
        firebase.app().functions('europe-west2').httpsCallable('nativeLogin')({}).then(function(r){
          var n = r.data || {};
          if (!n.open) return;
          if (n.password) { try { localStorage.setItem(k, 'done'); } catch (e){} return; }
          location.href = 'native.html?from=' + encodeURIComponent((location.pathname.split('/').pop() || 'index.html') + location.search + location.hash);
        }).catch(function(){});
      });
    }).catch(function(){});
  });
  // In a new group (#152): once, they're sent to Get started, but only if that group's steps
  // aren't all done (the onboarding callable): someone accepted through Ask for another group did
  // them before asking; someone a PI or admin placed there may not have. The group last seen is
  // remembered in this browser, per person; the first time there's none, so nothing happens (the
  // home page shows the steps anyway). Only from the server's answer (getMyAccess), never while
  // viewing as a group.
  function groupChanged(email, group){
    if (!email || !group) return;
    var k = 'boldGroup:' + email, was = null;
    try { was = localStorage.getItem(k); localStorage.setItem(k, group); } catch (e){ return; }
    if (!was || was === group) return;
    firebase.app().functions('europe-west2').httpsCallable('onboarding')({}).then(function(r){
      if (r.data && Array.isArray(r.data.steps) && !r.data.done) location.href = 'onboarding.html';
    }).catch(function(){});
  }
  // fn() once the Functions SDK is there: loaded (same pinned version) if the page hasn't it.
  function withFunctions(fn){
    if (firebase.functions) return fn();
    var app = document.querySelector('script[src*="firebase-app-compat.js"]');
    if (!app) return;
    var el = document.createElement('script');
    el.src = app.src.replace('firebase-app-compat.js', 'firebase-functions-compat.js');
    el.onload = function(){ viewAsCalls(); fn(); };
    document.head.appendChild(el);
  }
  BOLD.isFullWrite = function(){ return !!(access && access.fullWrite); };
  // A list's List | Grid switch (projects.css .view-toggle, .proj-views): `views` gets data-view,
  // each .view-btn in `toggle` its aria-pressed, and the choice is remembered in this browser (`key`).
  // Projects, How to and the Service desk share it.
  BOLD.mountViewToggle = function(toggle, views, key){
    if (!toggle || !views) return;
    var btns = toggle.querySelectorAll('.view-btn');
    function set(view){
      if (view !== 'grid') view = 'list';
      views.setAttribute('data-view', view);
      Array.prototype.forEach.call(btns, function(b){ b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view)); });
      try { localStorage.setItem(key, view); } catch (e){}
    }
    Array.prototype.forEach.call(btns, function(b){ b.addEventListener('click', function(){ set(b.getAttribute('data-view')); }); });
    var saved = null; try { saved = localStorage.getItem(key); } catch (e){}
    set(saved);
  };

  // ---------- who can see this page: a chip at its top right, and its panel ----------
  // The chip says who can see the page; it opens the page's row of the BOLDiquette's Who
  // can see what as a ladder (each group can do what the groups below it can): for each
  // action, the lowest group allowed. Everyone can open it; PIs and admins propose a change
  // there, as a proposal on the BOLDiquette that another PI or admin accepts, and the chip
  // says while one waits.
  // The pages, as the table names them (functions/access.js PAGES, kept in sync by hand).
  var AREA_NAMES = { boldiquette: 'BOLDiquette', projects: 'Projects', 'problem-bank': 'Problem Bank', profile: 'Your profile', calendar: 'Calendar', 'ml-cycle': 'ML Conference Cycle',
    people: 'People', requests: 'Requests', events: 'Events', agents: 'Agents', tools: 'Tools', skills: 'Skills', guides: 'How to',
    'service-desk': 'Service desk', 'get-started': 'Get started', search: 'Search', changelog: 'Changes',
    experimental: 'Experimental', conversations: 'Conversations', 'gpu-servers': 'GPU servers', partnerships: 'Partnerships',
    'text-library': 'Text library' };
  BoldCollections.all.forEach(function(d){ if (!AREA_NAMES[d.area]) AREA_NAMES[d.area] = d.title; });
  BOLD.areaName = function(a){ return AREA_NAMES[a] || a; };
  var WHAT = ['view', 'edit'];
  // Everyone signed in sees everything (the table headed Page | Edit, 2026-11-04): only who acts is chosen.
  function isOpen(){
    var p = (branch && branch.pages) || (access && access.pages) || {}, keys = Object.keys(p);
    return keys.length > 0 && keys.every(function(k){ return (p[k] || {}).view === 'everyone'; });
  }
  function rowsShown(){ return isOpen() ? ['edit'] : WHAT; }
  var WHAT_ROW = { view: 'View', edit: 'Edit' };
  var WHAT_VERB = { view: 'view', edit: 'edit' };
  var LADDER = ['everyone', 'associate', 'internal', 'staff', 'exec', 'none'];
  var LADDER_HEAD = { everyone: 'Everyone', pan: 'PAN-BOLD', associate: 'Associate', internal: 'Internal', staff: 'Staff', exec: 'Exec', none: 'Nobody' };
  var ACCESS_INTRO = 'Who can view each page of BOLD.OS, and who can edit it (on the BOLDiquette, How to, Skills and Tools, by proposing). Everyone means everyone signed in; each group can do everything the groups below it can; — is nobody. Whoever can propose changes to the BOLDiquette proposes changes to this table; only PIs and admins change who is in which group.';
  var ICON_EYE = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M1 8s2.6-4.5 7-4.5S15 8 15 8s-2.6 4.5-7 4.5S1 8 1 8z"/><circle cx="8" cy="8" r="2"/></svg>';
  var panel = null;      // open: { lv: {view, edit, propose}, note, busy, error, done }
  var waiting = null;    // this page's row in an open proposal: { id, lv } | null
  var waitingUnsub = null;
  function pageArea(){ var sh = document.getElementById('shell'); return sh && sh.getAttribute('data-area'); }
  function currentLevels(area){ var lv = {}; WHAT.forEach(function(w){ lv[w] = levelFor(area, w); }); return lv; }
  function sameLevels(a, b){ return WHAT.every(function(w){ return a[w] === b[w]; }); }
  function groupName(l){ return l === 'everyone' ? 'Everyone' : l === 'none' ? 'Nobody' : LEVEL_NAMES[l]; }
  function who(l){ return l === 'everyone' ? 'Everyone' : l === 'none' ? 'Nobody' : l === 'exec' ? 'BOLD-exec' : LEVEL_NAMES[l] + ' and above'; }
  // One sentence for the ladder: "BOLD-internal and above can view and edit it."
  function sentence(lv){
    if (isOpen()) return 'Everyone signed in sees it; ' + (lv.edit === 'everyone' ? 'everyone' : who(lv.edit)) + ' can act on it.';
    if (lv.view === lv.edit) return who(lv.view) + ' can view and edit it.';
    var low = function(l){ var s = who(l); return l === 'none' || l === 'everyone' ? s.charAt(0).toLowerCase() + s.slice(1) : s; };
    return who(lv.view) + ' can view it; ' + low(lv.edit) + ' can edit it.';
  }
  // Pure: a table cell or row ↔ levels, as functions/access.js reads them.
  var norm = function(c){ return String(c || '').replace(/[*_`]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim().toLowerCase(); };
  function levelOfCell(c){
    c = norm(c);
    if (c === '' || c === '-' || c === '—' || c === '–') return 'none';
    return LADDER.filter(function(l){ return norm(groupName(l)) === c; })[0] || null;
  }
  function rowOf(body, area){
    var out = null;
    String(body || '').split('\n').forEach(function(l){
      if (out || !/^\s*\|/.test(l)) return;
      var cells = l.trim().replace(/^\||\|$/g, '').split('|');
      if (norm(cells[0]) !== norm(AREA_NAMES[area])) return;
      // View | Edit; a row as the table first was (View | Edit | Propose) reads as functions/access.js reads it.
      // Page | Edit (everyone sees everything): View is Everyone.
      var old = cells.length >= 4, lv = cells.length === 2 ? { view: 'everyone', edit: levelOfCell(cells[1]) }
        : { view: levelOfCell(cells[1]), edit: levelOfCell(cells[old ? (REVIEWED.indexOf(area) >= 0 ? 3 : 2) : 2]) };
      if (lv.view && lv.edit) out = lv;
    });
    return out;
  }
  function accessRow(area, lv){ return '| ' + AREA_NAMES[area] + ' | ' + rowsShown().map(function(w){ return lv[w] === 'none' ? '—' : groupName(lv[w]); }).join(' | ') + ' |'; }
  // The part's new body: this page's row replaced (or added), the rest as it is.
  function accessBody(body, area, lv){
    if (!body) {
      var pages = Object.assign({}, access.pages); pages[area] = lv;
      return ACCESS_INTRO + '\n\n| Page | View | Edit |\n|---|---|---|\n' + Object.keys(AREA_NAMES).map(function(k){
        var q = pages[k] || {};
        return accessRow(k, { view: q.view || 'internal', edit: q.edit || 'internal' });
      }).join('\n');
    }
    // In the table headed Page (the part also has the groups' ranks and the roles), as
    // functions/access.js setAccessRow.
    var lines = body.split('\n'), last = -1, done = false, inTable = false;
    lines = lines.map(function(l, i){
      if (!/^\s*\|/.test(l)) { inTable = false; return l; }
      var first = norm(l.trim().replace(/^\|/, '').split('|')[0]);
      if (first === 'page') { inTable = true; last = i; return l; }
      if (!inTable) return l;
      last = i;
      if (first === norm(AREA_NAMES[area])) { done = true; return accessRow(area, lv); }
      return l;
    });
    if (!done) { if (last === -1) lines.push('', '| Page | View | Edit |', '|---|---|---|', accessRow(area, lv)); else lines.splice(last + 1, 0, accessRow(area, lv)); }
    return lines.join('\n');
  }
  // An open proposal changing this page's row (the newest), for the chip and the panel.
  function watchWaiting(){
    if (waitingUnsub) { waitingUnsub(); waitingUnsub = null; }
    waiting = null;
    var area = pageArea();
    if (!area || !access || !access.e || !firebase.firestore || !BOLD.can('boldiquette', 'view')) return;
    waitingUnsub = firebase.firestore(BOLD.getApp()).collection('handbook').doc('boldiquette').collection('proposals')
      .where('status', '==', 'open').onSnapshot(function(snap){
        var cur = currentLevels(area);
        waiting = null;
        snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); }).sort(function(a, b){ return b.at - a.at; }).some(function(q){
          var changes = q.kind === 'batch' ? (q.changes || []) : [q];
          return changes.some(function(c){
            // One row (kind 'access'), or the whole part with this page's row in it.
            var lv = c.kind === 'access' ? (c.area === area && c.after) : c.partId === 'access' && c.after && rowOf(c.after.body, area);
            if (lv && !sameLevels(lv, cur)) { waiting = { id: q.id, lv: lv }; return true; }
            return false;
          });
        });
        drawAccess();
      }, function(){ waiting = null; drawAccess(); });
  }
  function ladderHtml(lv, ghost, editable){
    var head = '<div class="ac-row ac-head"><span></span>' + LADDER.map(function(l){ return '<span' + (l === 'everyone' ? ' title="Everyone signed in (PAN-BOLD and above)"' : '') + '>' + esc(LADDER_HEAD[l]) + '</span>'; }).join('') + '</div>';
    return '<div class="ac-ladder" role="group" aria-label="Who can see this page">' + head + rowsShown().map(function(w){
      var at = LADDER.indexOf(lv[w]), ghostAt = ghost ? LADDER.indexOf(ghost[w]) : -1;
      return '<div class="ac-row" role="radiogroup" aria-label="' + esc(WHAT_ROW[w]) + '"><span class="ac-what">' + esc(WHAT_ROW[w]) + '</span>' + LADDER.map(function(l, i){
        var on = lv[w] === 'none' ? l === 'none' : (l !== 'none' && i >= at);
        var cls = 'ac-cell' + (on ? ' is-on' : '') + (i === at ? ' is-pick' : '') + (ghost && (ghost[w] === 'none' ? l === 'none' : l !== 'none' && i >= ghostAt) ? ' is-ghost' : '');
        var tip = who(l) + ' can ' + WHAT_VERB[w] + ' it';
        return '<button type="button" class="' + cls + '" role="radio" aria-checked="' + (i === at) + '" data-what="' + w + '" data-level="' + l + '" title="' + esc(tip) + '"' +
          (editable ? '' : ' disabled') + '><span class="ac-dot"></span></button>';
      }).join('') + '</div>';
    }).join('') + '</div>';
  }
  var brOpen = false;   // (the branch button's list, before it became a page: proposals.html)
  // Proposed changes you haven't seen: opened or changed by others since you last opened proposals.html (kept in this
  // browser, per person). The branch button has a dot while there are some.
  function seenKey(){ return 'boldProposalsSeen:' + ((access && access.e) || ''); }
  function unseen(){
    var seen = 0;
    try { seen = Number(localStorage.getItem(seenKey())) || 0; } catch (e){}
    return (branchList || []).some(function(b){ return !b.mine && (b.since || 0) > seen; });
  }
  BOLD.markProposalsSeen = function(){ try { localStorage.setItem(seenKey(), String(Date.now())); } catch (e){} drawAccess(); };
  // The proposed changes, all of them (proposals.html, pages/proposals.js; a page's "N proposed changes", #proposals).
  BOLD.openBranches = function(){ location.href = 'proposals.html'; };
  var ICON_BRANCH = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><circle cx="4.5" cy="3.5" r="1.6"/><circle cx="4.5" cy="12.5" r="1.6"/><circle cx="11.5" cy="5.5" r="1.6"/><path d="M4.5 5.1v5.8M11.5 7.1c0 2.6-2.2 3.4-5.4 4.4"/></svg>';
  function drawAccess(){
    var el = document.getElementById('pageAccess'), area = pageArea();
    if (!el) return;
    // On every page for whoever is signed in, so the masthead is the same everywhere. A page
    // that isn't in Who can see what (the home page) is for everyone signed in.
    if (!access || !access.e) { el.hidden = true; el.innerHTML = ''; return; }
    var row = !!(area && AREA_NAMES[area]), cur = row ? currentLevels(area) : { view: 'everyone', edit: 'everyone' };
    // In the masthead, as GitHub's icon buttons: who can see this page (a dot while a change
    // to it waits), and the Version (branches): main, or the site as an open proposal would make it.
    var seeTip = (isOpen() ? 'Who can act on this page: ' + groupName(cur.edit) : 'Who can see this page: ' + groupName(cur.view)) + (waiting ? ' · 1 change waiting' : '');
    var brTip = branch ? 'Proposed changes · you’re on ' + branchLabel(branch) : 'Proposed changes';
    // The Version button, for everyone signed in: it's where the open proposals are seen (the
    // BOLDiquette's and guides' "Proposed changes" are there, 2026-11-05).
    var proposes = true;
    var html = '<button type="button" class="mast-btn ac-chip' + (waiting ? ' has-dot' : '') + '" aria-expanded="' + !!panel + '" aria-controls="acPanel" title="' + esc(seeTip) + '" aria-label="' + esc(seeTip) + '">' + ICON_EYE + '</button>' +
      // The branch button: the page of every proposed change (proposals.html, as GitHub's pull requests), lit while
      // you're on one.
      (proposes ? '<a class="mast-btn ac-chip br-chip' + (branch ? ' is-on' : '') + (unseen() ? ' has-dot' : '') + '" href="proposals.html" title="' + esc(brTip + (unseen() ? ' · new since you last looked' : '')) + '" aria-label="' + esc(brTip + (unseen() ? ' · new since you last looked' : '')) + '">' + ICON_BRANCH + '</a>' : '');
    if (panel && !row) {
      html += '<div class="ac-panel" id="acPanel" role="dialog" aria-label="Who can see this page"><div class="ac-title">Who can see this page</div>' +
        '<p class="ac-sentence">Everyone signed in. It isn’t one of the pages in the BOLDiquette’s <a href="boldiquette.html#access">Who can see what</a>.</p>' +
        viewAsHtml() + '<div class="ac-actions"><button type="button" class="btn-text ac-close">Close</button></div></div>';
    } else if (panel) {
      var can = !!access.fullWrite || BOLD.can('boldiquette', 'edit'), lv = panel.lv, changed = !sameLevels(lv, cur);
      html += '<div class="ac-panel" id="acPanel" role="dialog" aria-label="Who can see this page"><div class="ac-title">' + (isOpen() ? 'Who can act on ' : 'Who can see ') + esc(AREA_NAMES[area]) + '</div>';
      if (panel.done) html += '<p class="ac-sentence">Proposed. Another PI or admin accepts it on <a href="' + esc(BOLD.branchPage(panel.done)) + '">its page</a>.</p>' +
        '<div class="ac-actions"><button type="button" class="btn-text ac-close">Close</button></div>';
      else {
        html += ladderHtml(lv, waiting && !changed ? waiting.lv : null, can) +
          '<p class="ac-sentence">' + esc(sentence(lv)) + '</p>' +
          (REVIEWED.indexOf(area) >= 0 ? '<p class="ac-note">Edits here are proposals that a PI or admin reviews.</p>' : '') +
          (waiting && !changed ? '<p class="ac-note">Waiting: ' + esc(sentence(waiting.lv)) + ' <a href="boldiquette.html#proposal-' + esc(waiting.id) + '">See it on the BOLDiquette</a>.</p>' : '');
        html += viewAsHtml();
        if (!can) html += (access.viewAs ? '' : '<p class="ac-note">' + esc(BOLD.cannotReason('boldiquette', 'edit')) + '</p>') + '<div class="ac-actions"><button type="button" class="btn-text ac-close">Close</button></div>';
        else html += (changed ? '<label class="ac-why" data-draft-scope="ac-why:' + esc(area) + '">Why?<textarea class="ac-note-input" maxlength="1000" rows="2">' + esc(panel.note || '') + '</textarea></label>' : '') +
          '<p class="ev-error"' + (panel.error ? '' : ' hidden') + '>' + esc(panel.error || '') + '</p>' +
          '<div class="ac-actions"><button type="button" class="btn-text ac-close">' + (changed ? 'Cancel' : 'Close') + '</button>' +
          '<button type="button" class="btn-box is-primary ac-propose"' + (!changed || panel.busy ? ' disabled' : '') + (changed ? '' : ' title="Change a row first"') + '>Propose change</button></div>';
      }
      html += '</div>';
    }
    el.innerHTML = html;
    el.hidden = false;
  }
  // View as: PIs and admins (and whoever is viewing as a group) see the site as a group.
  function viewAsHtml(){
    if (!access.fullWrite && !access.viewAs) return '';
    return '<div class="ac-viewas" role="radiogroup" aria-label="View the site as"><span class="ac-what">View as</span>' +
      VIEW_AS.slice().reverse().concat(['']).map(function(g){
        var on = (access.viewAs || '') === g;
        return '<button type="button" class="ac-as' + (on ? ' is-on' : '') + '" role="radio" aria-checked="' + on + '" data-view-as="' + g + '" title="' + esc(g ? 'See the site as ' + LEVEL_NAMES[g] + ' sees it' : 'See the site as you') + '">' + esc(g === 'pan' ? 'PAN-BOLD' : g ? LADDER_HEAD[g] : 'Yourself') + '</button>';
      }).join('') + '</div>';
  }
  // For the BOLDiquette's list of proposed changes (pages/guide.js): a one-row proposal in
  // words, and the part with it applied.
  BOLD.accessProposal = {
    pageName: function(area){ return AREA_NAMES[area] || area; },
    levelName: function(l){ return l === 'none' ? '—' : groupName(l); },
    // "Who can see Calendar: View and Edit, BOLD-internal → BOLD-associate"
    describe: function(q){
      var b = q.before || {}, a = q.after || {}, n = BOLD.accessProposal.levelName;
      var ch = WHAT.filter(function(w){ return b[w] !== a[w]; });
      var what = !ch.length ? 'no change' : ch.length === 2 && b.view === b.edit && a.view === a.edit ? 'View and Edit, ' + n(b.view) + ' → ' + n(a.view)
        : ch.map(function(w){ return WHAT_ROW[w] + ', ' + n(b[w]) + ' → ' + n(a[w]); }).join('; ');
      return 'Who can see ' + (AREA_NAMES[q.area] || q.area) + ': ' + what;
    },
    body: function(body, area, lv){ return accessBody(body, area, lv); },
  };
  function proposeAccess(){
    var area = pageArea(), u = auth && auth.currentUser;
    if (!String(panel.note || '').trim()) { panel.error = 'Say why, for whoever reviews it.'; drawAccess(); return; }
    var lv = Object.assign({}, panel.lv);
    panel.busy = true; panel.error = ''; drawAccess();
    // Just this page's row: accepting it sets that row in the table as it is then
    // (functions/index.js appliedProposal), whatever else changes in the part meanwhile.
    BOLD.commit({ collection: 'handbook', slug: 'boldiquette' }, {
      kind: 'access', partId: 'access', area: area, before: currentLevels(area), after: { view: lv.view, edit: lv.edit }, note: String(panel.note).trim(),
    }).then(function(d){ panel.busy = false; panel.done = d.id; drawAccess(); }, function(err){
      if (err && err.cancelled) { panel.busy = false; drawAccess(); return; }
      console.error('[BOLD Lab] proposing who can see what failed', err);
      panel.busy = false; panel.error = 'Couldn’t propose it — try again.'; drawAccess();
    });
  }
  // Whoever can edit a page can view it: raising View raises Edit with it, and lowering
  // Edit lowers View with it. Nobody viewing it means nobody edits it.
  function setLevel(w, l){
    var lv = panel.lv, rank = function(x){ return LADDER.indexOf(x); };
    lv[w] = l;
    if (w === 'view' && lv.edit !== 'none' && (l === 'none' || rank(lv.edit) < rank(l))) lv.edit = l;
    if (w === 'edit' && l !== 'none' && rank(l) < rank(lv.view)) lv.view = l;
  }
  document.addEventListener('click', function(e){
    var box = document.getElementById('pageAccess');
    if (!box) return;
    if (!box.contains(e.target)) {
      if (panel && !panel.busy && !(panel.note && !panel.done)) { panel = null; drawAccess(); }
      if (brOpen) { brOpen = false; drawAccess(); }
      return;
    }
    var t = e.target.closest('button');
    if (!t || t.disabled) return;
    if (t.classList.contains('br-chip')) { brOpen = !brOpen; if (brOpen) { panel = null; loadBranches(); } drawAccess(); return; }
    if (t.classList.contains('br-close')) { brOpen = false; drawAccess(); return; }
    if (t.classList.contains('br-item')) {
      var r = t.getAttribute('data-ref');
      if (branch ? branch.ref === r : !r) { brOpen = false; drawAccess(); return; }
      BOLD.setBranch(r ? (branchList || []).filter(function(b){ return b.ref === r; })[0] : null, { go: !!r });
      return;
    }
    if (t.classList.contains('ac-chip')) brOpen = false;
    if (t.classList.contains('ac-chip')) panel = panel ? null : { lv: pageArea() && AREA_NAMES[pageArea()] ? currentLevels(pageArea()) : { view: 'everyone', edit: 'everyone' }, note: '' };
    else if (t.classList.contains('ac-close')) panel = null;
    else if (t.classList.contains('ac-cell')) setLevel(t.getAttribute('data-what'), t.getAttribute('data-level'));
    else if (t.classList.contains('ac-propose')) { proposeAccess(); return; }
    else if (t.classList.contains('ac-as')) { if (t.getAttribute('aria-checked') !== 'true') BOLD.setViewAs(t.getAttribute('data-view-as')); return; }
    drawAccess();
    var again = panel && box.querySelector('.ac-cell[data-what="' + t.getAttribute('data-what') + '"][data-level="' + t.getAttribute('data-level') + '"]');
    if (again) again.focus();
  });
  document.addEventListener('keydown', function(e){
    if (e.key === 'Escape' && brOpen) { brOpen = false; drawAccess(); var bc = document.querySelector('#pageAccess .br-chip'); if (bc) bc.focus(); return; }
    if (e.key === 'Escape' && panel && !panel.busy) { panel = null; drawAccess(); var c = document.querySelector('#pageAccess .ac-chip'); if (c) c.focus(); }
  });
  document.addEventListener('input', function(e){
    if (e.target.classList && e.target.classList.contains('ac-note-input') && panel) panel.note = e.target.value;
  });
  // Watched again when the person, the table or the page changes. A remembered visit's
  // access comes before the page's body (and its area) is there: watched once it is.
  var watchedFor = null;
  function rewatch(a){
    var key = pageArea() + '|' + a.e + '|' + JSON.stringify(a.pages);
    if (watchedFor !== key) { watchedFor = key; watchWaiting(); }
  }
  BOLD.onAccess(function(a){
    rewatch(a);
    if (!panel || panel.done) drawAccess();
  });
  document.addEventListener('DOMContentLoaded', function(){ if (access) rewatch(access); drawAccess(); });

  /* ---------- shell: sidebar state + gating ---------- */

  // The gate when signed in but the page is for groups above theirs.
  function showLevelGate(gate, area, what){
    if (!gate) return;
    var level = levelFor(area, 'view');
    if (what === 'list' && rankOf(levelFor(area, 'edit')) < rankOf(level)) level = levelFor(area, 'edit');
    gate.innerHTML = '<div class="gate-box"><h1>Not open to your group</h1>' +
      '<p>This page is for ' + esc(LEVEL_NAMES[level]) + ' and above; you’re in ' + esc(LEVEL_NAMES[access.group] || 'PAN-BOLD') + '. ' +
      '<a href="boldiquette.html#access">Who can see what</a>.</p>' +
      '<a class="gate-signup-btn" href="group-request.html">Ask for another group</a></div>';
    gate.setAttribute('data-level-gate', '');
    gate.hidden = false;
  }

  // Called right after the opening <div class="shell">.
  // The way back to a checklist (onboarding's steps: Ask for another group, Get started, the home
  // page). Following one of its links (a[data-checklist]) remembers the page, in this tab; every
  // other page then shows "← Back to <it>" at the bottom right, with × to forget it. Back on the
  // checklist it hides; sending the request forgets it (BOLD.checklistBack.clear()).
  BOLD.checklistBack = (function(){
    var KEY = 'boldChecklist';
    var here = function(){ return location.pathname.split('/').pop() || 'index.html'; };
    var read = function(){ try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e){ return null; } };
    function clear(){ try { sessionStorage.removeItem(KEY); } catch (e){} var b = document.getElementById('checklistBack'); if (b) b.remove(); }
    document.addEventListener('click', function(e){
      var a = e.target.closest && e.target.closest('a[data-checklist]');
      if (!a) return;
      try { sessionStorage.setItem(KEY, JSON.stringify({ page: here(), url: here() + location.search + location.hash, label: a.getAttribute('data-checklist') })); } catch (err){}
    }, true);
    function show(){
      var c = read();
      if (!c || !c.url || c.page === here() || document.getElementById('checklistBack')) return;
      var bar = document.createElement('div');
      bar.id = 'checklistBack'; bar.className = 'checklist-back'; bar.setAttribute('role', 'navigation'); bar.setAttribute('aria-label', 'Back to the checklist');
      bar.innerHTML = '<a href="' + BOLD.escapeHtml(c.url) + '">← Back to ' + BOLD.escapeHtml(c.label || 'the checklist') + '</a>' +
        '<button type="button" aria-label="Close" title="Close">×</button>';
      bar.querySelector('button').addEventListener('click', clear);
      document.body.appendChild(bar);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show); else show();
    return { clear: clear };
  })();

  BOLD.mountShell = function(){
    var shell = document.getElementById('shell');
    // Saved sidebar state, applied before first paint so it doesn't animate in.
    try { if (localStorage.getItem('boldNavCollapsed') === '1') shell.classList.add('is-collapsed'); } catch (e){}
    if (BOLD.getAuth()) BOLD.onUser(loadAccess);
    if (shell.hasAttribute('data-public')) return;
    // The page's area in Who can see what (front matter `area`); without one, BOLD-internal's.
    var area = shell.getAttribute('data-area') || 'internal', areaWhat = shell.getAttribute('data-area-what') || 'view';

    // Gated page: hidden until signed in and allowed. A cached sign-in shows it at once
    // instead of after Firebase Auth resolves; auth stays authoritative.
    shell.hidden = !hint || !BOLD.can(area, areaWhat);
    if (!BOLD.getAuth()) {
      document.addEventListener('DOMContentLoaded', function(){
        var gate = document.getElementById('pageGate');
        shell.hidden = true;
        if (!gate) return;
        gate.hidden = false;
        var p = gate.querySelector('p');
        if (p) p.textContent = 'Could not connect — reload, or check back shortly.';
      });
      return;
    }
    // Open to anyone signed out (front matter openSignedOut: the Festival's pages, which then show
    // only what's public, public-db.js); signed in, gated as any other page.
    var openSignedOut = shell.hasAttribute('data-open-signed-out');
    // Signed out there: a visitor's view, without the greyed-out controls or "Internal" (bold.css
    // .is-public-view), guessed from the last visit until auth says.
    var publicView = function(on){ document.documentElement.classList.toggle('is-public-view', !!on); };
    if (openSignedOut && !hint) publicView(true);
    BOLD.onUser(function(user){
      if (openSignedOut) publicView(!user);
      var gate = document.getElementById('pageGate');
      if (gate) gate.hidden = !!user || openSignedOut;
      if (!user) shell.hidden = !openSignedOut;
    });
    // A page whose own data says the viewer may see it lifts the gate (BOLD.allowPage): a
    // project's page, once the rules let them read the project as one of its people (#148).
    var allowed = false;
    BOLD.allowPage = function(){
      allowed = true; shell.hidden = false;
      var g = document.getElementById('pageGate');
      if (g && g.hasAttribute('data-level-gate')) g.hidden = true;
    };
    BOLD.onAccess(function(a){
      if (!a.e) return;   // signed out: the sign-in gate above
      var ok = allowed || BOLD.can(area, areaWhat);
      shell.hidden = !ok;
      // Allowed after all (the server's answer, a PI's say): the gate shown on the first guess goes.
      var shown = document.getElementById('pageGate');
      if (ok && shown && shown.hasAttribute('data-level-gate')) shown.hidden = true;
      if (!ok) {
        // Checked again when it's drawn: the server may have said yes by then.
        var show = function(){ if (!allowed && !BOLD.can(area, areaWhat)) showLevelGate(document.getElementById('pageGate'), area, areaWhat); };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show); else show();
      }
    });
  };

  // The sidebar shows only the pages the viewer may view ([data-area] on its groups and links).
  function sidebarAccess(){
    BOLD.onAccess(function(){
      Array.prototype.forEach.call(document.querySelectorAll('#sidebar [data-area]'), function(el){
        el.hidden = !BOLD.can(el.getAttribute('data-area'), el.getAttribute('data-area-what') || 'view');
      });
      // A group the viewer can't open still shows for a link in it they can (Get started under the
      // Service desk, for PAN-BOLD): only those links, and its heading goes to the first of them.
      Array.prototype.forEach.call(document.querySelectorAll('#sidebar .nav-group[data-area]'), function(g){
        var label = g.querySelector('.nav-group-label');
        if (label && !label.hasAttribute('href')) label = null;   // a group with no page (Apps)
        if (label && !label.hasAttribute('data-href')) label.setAttribute('data-href', label.getAttribute('href'));
        var open = BOLD.can(g.getAttribute('data-area'), g.getAttribute('data-area-what') || 'view'), own = [];
        Array.prototype.forEach.call(g.querySelectorAll('.nav-sub'), function(a){
          var area = a.getAttribute('data-area');
          if (!area) a.hidden = !open; else if (!a.hidden) own.push(a);
        });
        g.hidden = !open && !own.length;
        if (label) label.setAttribute('href', open || !own.length ? label.getAttribute('data-href') : own[0].getAttribute('href'));
      });
      // A divider shows only between groups the viewer sees: none first, last or twice in a row.
      var seen = false, pending = null;
      Array.prototype.forEach.call(document.querySelectorAll('#sidebar .nav-groups > *'), function(el){
        if (el.classList.contains('nav-sep')) { el.hidden = true; if (seen) pending = el; seen = false; return; }
        if (el.hidden) return;
        if (pending) { pending.hidden = false; pending = null; }
        seen = true;
      });
    });
  }

  /* ---------- sidebar: the lists, the Service desk and the apps ---------- */

  // A group's sub-links come from Firestore: [data-nav-<key>] is filled from
  // load() → [{ title, href }]. The last list seen paints first (localStorage
  // `cacheKey`); Firestore stays authoritative.
  function firestoreNav(key, cacheKey, area, load){
    var group = document.querySelector('[data-nav-' + key + ']');
    if (!group) return;
    var page = location.pathname.split('/').pop() || 'index.html';
    function draw(list){
      // Only what it filled in before: links written in at build (Experimental's code ones) stay.
      Array.prototype.forEach.call(group.querySelectorAll('.nav-sub[data-loaded]'), function(a){ a.remove(); });
      var label = group.querySelector('.nav-group-label');
      var anyActive = false;
      list.forEach(function(e){
        var a = document.createElement('a');
        a.className = 'nav-link nav-sub';
        a.setAttribute('data-loaded', '');
        a.href = e.href;
        a.textContent = e.title;
        a.title = e.text || e.title;
        // Only its organisers, PIs and admins see it until it's released.
        if (e.hidden) { a.classList.add('nav-hidden'); a.title = e.title + ' (hidden: not released yet)'; }
        if (e.external) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
        var on = e.href === page || e.href === page + location.search;
        if (on) { a.classList.add('active'); anyActive = true; }
        group.appendChild(a);
      });
      // On one of these, not on the group's own page (its first link, in site.js).
      if (anyActive) {
        label.classList.remove('active');
        Array.prototype.forEach.call(group.querySelectorAll('.nav-sub.active:not([data-loaded])'), function(a){ a.classList.remove('active'); });
      }
    }
    try { draw(JSON.parse(localStorage.getItem(cacheKey) || '[]')); } catch (e){}
    BOLD.onAccess(function(){
      if (!BOLD.can(area, 'view') || !firebase.firestore) return;
      load(firebase.firestore(BOLD.getApp())).then(function(list){
        draw(list);
        // What only this person may see isn't remembered for whoever signs in next.
        try { localStorage.setItem(cacheKey, JSON.stringify(list.filter(function(e){ return !e.hidden; }))); } catch (e){}
      }).catch(function(err){ console.error('[BOLD Lab] loading the ' + key + ' for the sidebar failed', err); });
    });
  }

  // The Text library (text-library.html): BOLD-exec's reusable texts. Its link is written in
  // here, not in site.js's nav — one group, shown only to whoever may view it (sidebarAccess's
  // [data-area] keeps it out of everyone else's menu).
  function textLibraryNav(){
    var groups = document.querySelector('#sidebar .nav-groups');
    if (!groups || groups.querySelector('.nav-group[data-area="text-library"]')) return;
    var on = (location.pathname.split('/').pop() || 'index.html') === 'text-library.html';
    var g = document.createElement('div');
    g.className = 'nav-group';
    g.setAttribute('data-area', 'text-library');
    g.innerHTML = '<div class="nav-group-head">' +
      '<a class="nav-group-label' + (on ? ' active' : '') + '" href="text-library.html">Text library</a>' +
      '<button class="nav-group-toggle" type="button" aria-label="Open or close Text library"></button></div>';
    groups.appendChild(g);
  }

  // The lists (collections.js): each entry's sub-links are the list's items, loaded and in the order of its page
  // (lists.js BoldLists), a hidden one marked so for whoever sees it.
  function listsNav(){
    BoldCollections.all.forEach(function(d){
      if (d.menu !== 'items') return;
      firestoreNav(d.key, 'boldNav:' + d.key, d.area, function(db){
        return BoldLists.get(db, d).then(function(rows){ return rows.map(function(r){ return { title: r.title, href: r.href, hidden: r.hidden }; }); });
      });
    });
  }

  // The Service desk's cards (serviceDesk; pages/service-desk.js), in their order: a card's page or
  // link, or its own page (service-desk-card.html?card=<id>) when it holds a file or nothing yet. A card whose page
  // is already a fixed link of the group (Get started, which has an area of its own) isn't repeated.
  function deskNav(){
    var group = document.querySelector('[data-nav-desk]');
    var fixed = {};
    if (group) Array.prototype.forEach.call(group.querySelectorAll('.nav-sub:not([data-loaded])'), function(a){ fixed[a.getAttribute('href')] = true; });
    firestoreNav('desk', 'boldNavDesk', 'service-desk', function(db){
      return db.collection('serviceDesk').get().then(function(snap){
        return snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); })
          .filter(function(c){ return c.title; })
          .sort(function(a, b){ return (a.order || 0) - (b.order || 0); })
          .map(function(c){ return { title: c.title, href: (!(c.file && c.file.path) && c.href) || 'service-desk-card.html?card=' + encodeURIComponent(c.id) }; })
          .filter(function(c){ return !fixed[c.href]; });
      });
    });
  }

  // The apps: research's (registry-links.js), then the ones added in Settings › Apps (apps/{id}), by title. Each opens in a new tab.
  function appsNav(){
    firestoreNav('apps', 'boldNavApps', 'service-desk', function(db){
      return Promise.all([
        BOLDRegistryLinks.loadServiceUrls().catch(function(){ return null; }),
        db.collection('apps').get().then(function(s){ return s.docs.map(function(d){ return d.data(); }); }, function(err){ console.error('[BOLD Lab] loading the apps for the sidebar failed', err); return []; }),
      ]).then(function(r){
        var added = r[1].filter(function(x){ return x.title && /^https:\/\//.test(x.url || ''); })
          .sort(function(a, b){ return a.title.localeCompare(b.title); });
        return BOLDRegistryLinks.researchApps(r[0]).concat(added).map(function(x){ return { title: x.title, href: x.url, text: x.text, external: true }; });
      });
    });
  }

  // The experiments (experiments/{id}, pages/experimental.js), by title, each to its page (experiment.html).
  function experimentsNav(){
    firestoreNav('experiments', 'boldNavExperiments', 'experimental', function(db){
      return db.collection('experiments').get().then(function(snap){
        return snap.docs.map(function(d){ return { id: d.id, title: d.data().title }; }).filter(function(x){ return x.title; })
          .map(function(x){ return { title: x.title, href: 'experiment.html?id=' + encodeURIComponent(x.id) }; })
          .sort(function(a, b){ return a.title.localeCompare(b.title); });
      });
    });
  }

  /* ---------- behaviour: gate button, sidebar collapse, mobile drawer ---------- */

  document.addEventListener('DOMContentLoaded', function(){
    var gateBtn = document.getElementById('gateSignInBtn');
    if (gateBtn) gateBtn.addEventListener('click', function(){ BOLD.signIn(); });
    Array.prototype.forEach.call(document.querySelectorAll('.gate-other'), function(box){ box.addEventListener('click', function(e){ var b = e.target.closest('[data-way]'); if (b) BOLD.signIn(null, b.getAttribute('data-way')); }); });
    var gateErrors = document.querySelectorAll('.gate-error');
    if (gateErrors.length && BOLD.getAuth() && BOLD.redirectResult) BOLD.redirectResult.catch(function(err){
      Array.prototype.forEach.call(gateErrors, function(p){ p.textContent = BOLD.signInProblem(err); p.hidden = false; });
    });

    var shell = document.getElementById('shell');
    if (!shell) return;
    if (BOLD.getAuth()) { textLibraryNav(); sidebarAccess(); listsNav(); deskNav(); appsNav(); experimentsNav(); }
    var toggle = document.getElementById('navToggle');
    var collapse = document.getElementById('sidebarCollapse');
    var backdrop = document.getElementById('sidebarBackdrop');
    var sidebar = document.getElementById('sidebar');

    function setCollapsed(on){
      shell.classList.toggle('is-collapsed', on);
      if (collapse){
        collapse.innerHTML = on ? '&raquo;' : '&laquo;';
        collapse.setAttribute('aria-label', on ? 'Expand navigation' : 'Collapse navigation');
      }
      try { localStorage.setItem('boldNavCollapsed', on ? '1' : '0'); } catch (e){}
    }
    function openNav(){
      shell.classList.add('is-nav-open');
      if (toggle) toggle.setAttribute('aria-expanded', 'true');
    }
    function closeNav(){
      shell.classList.remove('is-nav-open');
      if (toggle) toggle.setAttribute('aria-expanded', 'false');
    }

    if (collapse) collapse.addEventListener('click', function(){
      setCollapsed(!shell.classList.contains('is-collapsed'));
    });
    if (toggle) toggle.addEventListener('click', function(){
      if (shell.classList.contains('is-nav-open')) { closeNav(); } else { openNav(); }
    });
    if (backdrop) backdrop.addEventListener('click', closeNav);
    if (sidebar){
      Array.prototype.slice.call(sidebar.querySelectorAll('.nav-link')).forEach(function(a){
        a.addEventListener('click', closeNav);
      });
      // A group's name or its dash fixes it open or closed: an open group (on its own
      // page, or fixed open) closes; any other opens. Nothing opens on hover.
      // Remembered per group (by its page) across pages.
      var fixed = {};
      try { fixed = JSON.parse(localStorage.getItem('boldNavGroups') || '{}') || {}; } catch (e){}
      Array.prototype.slice.call(sidebar.querySelectorAll('.nav-group')).forEach(function(group){
        var key = group.querySelector('.nav-group-label').getAttribute('href') || group.querySelector('.nav-group-label').textContent;
        var btn = group.querySelector('.nav-group-toggle');
        var label = group.querySelector('.nav-group-label').textContent;
        function isOpen(){
          return group.classList.contains('is-pinned') || (!group.classList.contains('is-shut') && !!group.querySelector('.active'));
        }
        function show(state){
          group.classList.toggle('is-pinned', state === 'open');
          group.classList.toggle('is-shut', state === 'closed');
          var open = isOpen();
          btn.setAttribute('aria-expanded', open ? 'true' : 'false');
          btn.setAttribute('aria-label', (open ? 'Close ' : 'Open ') + label);
          btn.title = open ? 'Close' : 'Open';
        }
        show(fixed[key]);
        // A group with sub-pages opens and closes on its name too; one without (Calendar) goes to its page.
        group.querySelector('.nav-group-label').addEventListener('click', function(e){
          if (!group.querySelector('.nav-sub:not([hidden])')) { closeNav(); return; }
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          btn.click();
        });
        btn.addEventListener('click', function(){
          var state = isOpen() ? 'closed' : 'open';
          show(state);
          fixed[key] = state;
          try { localStorage.setItem('boldNavGroups', JSON.stringify(fixed)); } catch (e){}
        });
      });
    }
    document.addEventListener('keydown', function(e){ if (e.key === 'Escape') closeNav(); });

    try {
      if (localStorage.getItem('boldNavCollapsed') === '1') setCollapsed(true);
    } catch (e){}
  });
})();
