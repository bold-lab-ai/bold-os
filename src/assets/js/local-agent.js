"use strict";

// Your local agent: hands something on BOLD.OS (a board's card, pages/project-work.js) to the coding agent on the
// reader's own computer. There's no protocol every agent shares (2026-12-13), so each has its own link, which opens it
// with the prompt written; none sends it, so its person reads it and presses Enter. One that has no link, or isn't
// installed (a page can't tell), gets the prompt by copying it, always shown.
// The prompt says where the card is, never what people wrote in it: the agent reads it on BOLD.OS, as its person.
// The choice is kept in this browser, as what's installed is this computer's.
// BoldLocalAgent.cardPrompt({ title, num, url, repo }) → the prompt; linkOf(tool id, prompt, repo) → its
// link ('' if none); repoOf(workspace, card) → 'owner/name' or ''; ask({ title, prompt, repo, effects, go }) opens the
// popup: go() does what `effects` says, → Promise.
var BoldLocalAgent = (function(){
  var ORG = 'bold-lab-ai', KEY = 'boldLocalAgent';
  var enc = encodeURIComponent;
  // where: what its link opens, said in the popup; repo: in the reader's copy of the repository, if it knows one.
  var TOOLS = [
    // https://code.claude.com/docs/en/deep-links: opens the clone of `repo` it was last used in, or the home folder.
    { id: 'claude', name: 'Claude Code', where: 'in a terminal', repo: true, link: function(p, repo){ return 'claude-cli://open?' + (repo ? 'repo=' + repo.split('/').map(enc).join('/') + '&' : '') + 'q=' + enc(p); } },
    // https://code.claude.com/docs/en/vs-code-settings
    { id: 'claude-vscode', name: 'Claude Code in VS Code', where: 'in the VS Code window you used last', link: function(p){ return 'vscode://anthropic.claude-code/open?prompt=' + enc(p); } },
    // https://learn.chatgpt.com/docs/reference/commands
    { id: 'codex', name: 'Codex', where: 'in its app', repo: true, link: function(p, repo){ return 'codex://new?prompt=' + enc(p) + (repo ? '&originUrl=' + enc('https://github.com/' + repo + '.git') : ''); } },
    // https://cursor.com/docs/reference/deeplinks
    { id: 'cursor', name: 'Cursor', where: 'in the window you used last', link: function(p){ return 'cursor://anysphere.cursor-deeplink/prompt?text=' + enc(p); } },
    { id: 'other', name: 'Another agent' }
  ];
  function toolOf(id){ return TOOLS.filter(function(t){ return t.id === id; })[0] || TOOLS[0]; }
  function linkOf(id, prompt, repo){ var t = toolOf(id); return t.link ? t.link(prompt, repo || '') : ''; }

  // Pure: the repository a card is about: the one it links an issue or pull request of, else the board's first.
  function repoOf(ws, card){
    ws = ws || {};
    var linked = ((card && card.links) || []).map(function(l){ return (/^([\w.-]+\/[\w.-]+)#\d+$/.exec(l.ref || '') || [])[1]; }).filter(Boolean)[0];
    var own = (/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(ws.ownRepoUrl || '') || [])[1];
    var r = linked || ((ws.work && ws.work.repos) || [])[0] || ws.repoName || own || '';
    return r && r.indexOf('/') < 0 ? ORG + '/' + r : r;
  }
  // Pure. One line of someone else's words (the title), without line breaks or characters that hide or turn text.
  function line(s){ return String(s || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim(); }
  function bytes(s){ return enc(s).replace(/%../g, 'x').length; }
  // Kept to MAX bytes, the title shortened to fit: on a Mac, Claude Code's link types its command, the prompt in base64,
  // into a new terminal window, and macOS drops what's past 1,024 characters (2026-12-13: a prompt of 785 bytes was cut).
  // 480 are 640 in base64, which leaves 384 for the rest of the command (134 to about 250).
  var MAX = 480;
  function cardPrompt(o){
    var head = 'BOLD.OS card ' + (o.num ? '#' + o.num + ' ' : '') + '"', rest = '"\n' + o.url + '\n' + (o.repo ? 'Code: ' + o.repo + '\n' : '') + '\n' +
      'Read it with the BOLD.OS tool `work`: list, then comments (the link has its project id and card). No such tool? Tell me to connect it: BOLD.OS profile, Agents.\n' +
      'Plan with me first. Ask before you push, open a PR or post on BOLD.OS.';
    var title = Array.from(line(o.title)), left = MAX - bytes(head + rest), short = title.slice();
    while (short.length > 12 && bytes(short.join('') + (short.length < title.length ? '…' : '')) > left) short.pop();
    return head + short.join('').trim() + (short.length < title.length ? '…' : '') + rest;
  }

  function saved(){ try { return localStorage.getItem(KEY) || ''; } catch (e){ return ''; } }
  function save(id){ try { localStorage.setItem(KEY, id); } catch (e){} }

  function ask(o){
    var esc = BOLD.escapeHtml, d = document.createElement('dialog'), done = false;
    d.className = 'confirm-dialog la-dialog';
    d.innerHTML = '<h2>' + esc(o.title) + '</h2>' +
      '<label class="la-pick">Your agent <select>' + TOOLS.map(function(t){ return '<option value="' + t.id + '">' + esc(t.name) + '</option>'; }).join('') + '</select></label>' +
      '<p>This will:</p><ul>' + (o.effects || []).map(function(e){ return '<li>' + esc(e) + '</li>'; }).join('') + '<li class="la-opens"></li></ul>' +
      BOLD.copyBoxHtml(o.prompt) +
      '<p class="la-note">It reads the card with BOLD.OS’s tools: <a href="profile.html#agents" target="_blank" rel="noopener">connect it</a> if you haven’t.</p>' +
      '<p class="la-said" role="status"></p>' +
      '<div class="confirm-actions"><button class="btn-box" type="button" data-no>Cancel</button><button class="btn-box is-primary" type="button" data-yes></button></div>';
    document.body.appendChild(d);
    var pick = d.querySelector('select'), yes = d.querySelector('[data-yes]'), no = d.querySelector('[data-no]'), said = d.querySelector('.la-said');
    function tool(){ return toolOf(pick.value); }
    function show(){
      var t = tool();
      d.querySelector('.la-opens').textContent = t.link ? 'Open ' + t.name + ' on this computer, ' + t.where + (t.repo && o.repo ? ', in your copy of ' + o.repo : '') + ', with this written: you send it' : 'Copy this, for you to paste into your agent';
      yes.textContent = done ? (t.link ? 'Open again' : 'Copy again') : t.link ? 'Assign and open' : 'Assign and copy';
    }
    function close(){ d.close(); d.remove(); }
    pick.value = toolOf(saved()).id;
    show();
    pick.addEventListener('change', function(){ said.textContent = ''; show(); });
    no.addEventListener('click', close);
    d.addEventListener('cancel', function(e){ e.preventDefault(); close(); });
    yes.addEventListener('click', function(){
      var t = tool();
      save(t.id);
      // Opened before anything's saved: a browser only lets a click do it.
      var out = t.link ? Promise.resolve(location.assign(linkOf(t.id, o.prompt, o.repo)))
        : navigator.clipboard ? navigator.clipboard.writeText(o.prompt) : Promise.reject(new Error('no clipboard'));
      out = out.then(function(){ return t.link ? 'If ' + t.name + ' didn’t open, copy the prompt above into your agent.' : 'Copied: paste it into your agent.'; },
        function(){ return 'Couldn’t copy it: copy the prompt above.'; });
      yes.disabled = true;
      (done ? Promise.resolve() : Promise.resolve(o.go())).then(function(){
        return out.then(function(text){ said.textContent = (done ? '' : 'Assigned to you. ') + text; done = true; no.textContent = 'Close'; });
      }, function(err){
        console.error('[BOLD Lab] assigning to a local agent failed', err);
        said.textContent = 'Couldn’t assign the card to you: try again.';
      }).then(function(){ yes.disabled = false; show(); });
    });
    d.showModal();
    yes.focus();
  }
  return { TOOLS: TOOLS, linkOf: linkOf, repoOf: repoOf, cardPrompt: cardPrompt, ask: ask };
})();
