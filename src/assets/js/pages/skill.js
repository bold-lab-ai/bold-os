// A skill's page (skill.html?skill=<name>) — one skills/{name} doc (see
// skills-common.js): its title and description, how to install it, and the
// files in it (SKILL.md first), each shown on click. Anyone changes it, as a guide,
// on a branch of the site (#324, functions/branches.js; BOLD.commit) — description,
// SKILL.md's instructions, and the files: add one empty or from the computer, rename,
// change or remove it — a commit on the branch you're on, or on main a new one, which
// you're then on; the page shows the skill as the branch you're on makes it. Its open
// proposed changes link to their own pages (proposal.html), where another PI or admin
// accepts or declines them (decideBranch). PIs
// and admins delete the skill (greyed out for everyone else). #edit opens the form. skill.html?new is the same form for a new skill ("+ Add a
// skill" on the skills page), with its name. Either form can import a whole
// skill's folder (skill-import.js), which fills everything in. The page's
// sections: the description (hero), Install (the Claude Code command), Content
// (the files), History (history.js: every version the server recorded, with
// what changed; PIs/admins restore one). Each save can carry a note. A skill
// that doesn't exist yet but is proposed (kind 'new', e.g. by an agent) shows its
// proposal instead, with its contents, for another PI or admin to accept or decline.
// One of Sofya's prompts (prompt-list.js; prompt.html?prompt=<key>, where skill.html sends it) is the same, but for its
// words alone: shown with the gaps BOLD.OS fills in marked, and only they change.
(function(){
  var esc = BOLD.escapeHtml;
  var S = window.BoldSkills;
  var body = document.getElementById('skillBody');
  if (!body || !BOLD.getAuth()) return;
  var db = null;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return; }
  var params = new URLSearchParams(location.search);
  var isNew = params.has('new');
  var name = params.get('skill') || params.get('prompt') || '';
  var P = !isNew && BoldPrompts.of(name);
  if (P && !params.has('prompt')) { location.replace('prompt.html?prompt=' + encodeURIComponent(name) + location.hash); return; }
  var ref = !isNew && S.NAME.test(name) ? db.collection('skills').doc(name) : null;
  // Firestore keeps a document under 1 MiB; leave room for the rest of it.
  var MAX_SIZE = 900000;

  var x = null, loaded = false, editing = isNew || (location.hash === '#edit' && !(P && P.locked)), fullWrite = false, me = null, open = 'SKILL.md';
  // Open proposed changes to it (each a branch's part here); a notice.
  var proposals = [], notice = '';
  var BACK = P ? '<a class="back-link" href="prompts.html">&larr; All prompts</a>' : '<a class="back-link" href="skills.html">&larr; All agent skills</a>';
  var EYEBROW = '<div><span class="eyebrow">' + (P ? 'Prompt' : 'Agent skill') + '</span></div>';
  function heading(){ return '<h1>' + esc(P ? P.title : x.title || x.name) + '</h1>' + (P ? '' : '<p class="skill-name"><code>' + esc(x.name) + '</code></p>'); }
  var CONTENT = ['title', 'description', 'body', 'files'];
  var historyWrap = document.getElementById('skillHistoryWrap'), histPanel = null;

  function skillMd(){
    return '---\nname: ' + x.name + '\ndescription: ' + JSON.stringify(x.description || '') + '\n---\n\n' + String(x.body || '').replace(/^\s+/, '');
  }
  function allFiles(){
    return [{ path: 'SKILL.md', content: skillMd() }].concat((x.files || []).slice().sort(function(a, b){ return a.path.localeCompare(b.path); }));
  }
  function sizeLabel(s){
    var n = new Blob([s]).size;
    return n < 1024 ? n + ' B' : (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
  }

  function controls(){
    if (P) return '<div class="event-controls"><button type="button" class="btn-text sk-edit"' + (P.locked ? ' disabled title="' + esc(P.locked) + '"' : '') + '>Propose a change</button></div>' +
      (P.locked ? '<p class="event-form-hint">' + esc(P.locked) + '</p>' : '');
    var off = fullWrite ? '' : ' disabled title="Only PIs and admins can delete a skill"';
    return '<div class="event-controls"><button type="button" class="btn-text sk-edit">Propose a change</button>' +
      '<button type="button" class="btn-text danger sk-delete"' + off + '>Delete</button></div>';
  }

  // ---------- proposed changes ----------
  var FIELDS = { title: 'Title', description: 'Description', body: 'Instructions (SKILL.md)', files: 'File' };
  function content(d){ var o = {}; CONTENT.forEach(function(k){ o[k] = d[k] !== undefined ? d[k] : (k === 'files' ? [] : ''); }); return o; }
  function mine(q){ return !!(me && q.by && String(q.by.email).toLowerCase() === me.email.toLowerCase()); }
  // A proposed new skill's changes are shown from the start: they are all there is to see.
  // The branch you're on, if it changes this skill: its part here (skills/{name}/proposals/<its id>).
  function branchQ(){
    var id = BOLD.branchId();
    return id ? proposals.filter(function(q){ return q.id === id; })[0] || null : null;
  }
  // fn() with x as shown: as the branch you're on makes it.
  function withShown(fn){
    var bq = branchQ(), x0 = x;
    if (bq && (bq.kind === 'skill' || bq.kind === 'new')) x = Object.assign({}, x || { name: name }, bq.after);
    try { return fn(); } finally { x = x0; }
  }
  // The open proposed changes, each linking to its page.
  function proposalsHtml(){
    var openQs = proposals.filter(function(q){ return q.status === 'open'; });
    if (!openQs.length) return '';
    return '<section class="block" id="proposals"><div class="block-head"><h2>' + (x ? 'Proposed changes' : 'Proposed') + '</h2></div>' +
      '<ul class="sk-proposals">' + openQs.map(function(q){
        var fresh = !x && q.kind === 'new';
        return '<li class="sk-proposal" id="q-' + esc(q.id) + '"><p class="sk-p-head">' + (fresh ? '<strong>A new skill</strong> · ' + esc((q.by && q.by.name) || 'Someone') + BOLD.agents.tagHtml(q) : '<strong>' + esc((q.by && q.by.name) || 'Someone') + '</strong>' + BOLD.agents.tagHtml(q)) +
            ' · ' + BoldHistory.when(q.editedAt || q.at) + (BOLD.branchId() === q.id ? ' · you’re on it' : '') + '</p>' +
          (q.note ? '<p class="sk-p-note">' + esc(q.note) + '</p>' : '') +
          '<div class="event-controls"><a class="btn-text" href="' + esc(BOLD.branchPage(q.branch || q.id)) + '">Its page</a></div></li>';
      }).join('') + '</ul></section>';
  }
  // On a branch: a line saying so, with its page.
  function branchHtml(){
    var b = BOLD.branch();
    if (!b) return '';
    return '<p class="sk-branch">You’re on <a href="' + esc(BOLD.branchPage(b.id)) + '">' + esc((b.num ? '#' + b.num + ' ' : '') + (b.title || 'a proposed change')) + '</a>: ' +
      (branchQ() ? 'the ' + (P ? 'prompt' : 'skill') + ' is shown as it makes it, and what you change is added to it.' : 'it doesn’t change this ' + (P ? 'prompt' : 'skill') + ' yet; what you change is added to it.') + '</p>';
  }

  // The Claude Code command, ready to copy.
  function installHtml(){
    return '<section class="block"><div class="block-head"><h2>Install</h2></div>' +
      BOLD.copyBoxHtml(S.installCommand(x.name)) +
      '</section>';
  }

  // A prompt's words, and the gaps in them.
  function gapsHtml(){
    var g = P.gaps || {}, names = Object.keys(g);
    return names.length ? '<dl class="prompt-gaps">' + names.map(function(n){ return '<dt><code>{{' + esc(n) + '}}</code></dt><dd>' + esc(g[n]) + (P.needs.indexOf(n) >= 0 ? ' <strong>Needed.</strong>' : '') + '</dd>'; }).join('') + '</dl>' +
      '<p class="event-form-hint">BOLD.OS fills these in. <code>{{#name}}…{{/name}}</code> is there only when that’s so, <code>{{^name}}…{{/name}}</code> only when it isn’t.</p>' : '';
  }
  function promptHtml(){
    var gaps = gapsHtml();
    return '<section class="block"><div class="block-head"><h2>What Sofya is told</h2></div><pre class="prompt-text">' +
      esc(x.body || '').replace(/\{\{[^{}]*\}\}/g, function(m){ return '<span class="prompt-gap">' + m + '</span>'; }) + '</pre></section>' +
      (gaps ? '<section class="block"><div class="block-head"><h2>Filled in</h2></div>' + gaps + '</section>' : '');
  }
  function filesHtml(){
    return '<section class="block"><div class="block-head"><h2>Content</h2></div><ul class="skill-files">' +
      allFiles().map(function(f){
        var on = f.path === open;
        var preview = /\.html?$/i.test(f.path) ? '<button type="button" class="btn-text sk-preview" data-use="file" data-path="' + esc(f.path) + '">Preview</button>' : '';
        return '<li class="skill-file' + (on ? ' is-open' : '') + '">' +
          '<div class="skill-file-head"><button type="button" class="skill-file-name" data-use="file" data-path="' + esc(f.path) + '" aria-expanded="' + on + '">' +
            esc(x.name + '/' + f.path) + '</button><span class="skill-file-size">' + sizeLabel(f.content) + '</span>' + preview + '</div>' +
          (on ? '<pre class="skill-file-body"><code>' + esc(f.content) + '</code></pre>' : '') + '</li>';
      }).join('') + '</ul></section>';
  }

  function fileRowHtml(f){
    return '<div class="sk-file" data-draft-scope="file:' + esc(f.path || 'new') + '"><div class="sk-file-head"><input type="text" class="sk-path" value="' + esc(f.path || '') + '" placeholder="e.g. references/style.md" spellcheck="false">' +
      '<button type="button" class="btn-text danger sk-remove">Remove</button></div>' +
      '<textarea class="sk-content mono no-tags" rows="8" spellcheck="false">' + esc(f.content || '') + '</textarea></div>';
  }

  function noteHtml(){
    return '<label>What you changed and why, for whoever reviews it<input type="text" class="sk-note" maxlength="300" placeholder="' + (P ? 'e.g. Shorter answers' : 'e.g. Clearer figure rules') + '"></label>' +
      '<p class="event-form-hint">' + (BOLD.branch() ? 'It’s added to the proposed change you’re on.' : 'Propose change opens a proposed change for someone else BOLD-internal to accept. Save draft opens it as a draft: nobody is asked yet.') + '</p>';
  }
  function actionsHtml(){
    return '<p class="ev-error" hidden></p>' +
      '<div class="event-form-actions"><button type="button" class="ev-save">' + (isNew ? 'Add skill' : BOLD.branch() ? 'Commit to ' + esc(BOLD.branch().num ? '#' + BOLD.branch().num : 'it') : 'Propose change') + '</button>' +
        (isNew || BOLD.branch() ? '' : '<button type="button" class="ev-save ev-stage sk-draft">Save draft</button>') + '<button type="button" class="ev-cancel">Cancel</button></div>';
  }
  function formHtml(){
    // An existing skill's form commits a change to it as the branch you're on shows it.
    return withShown(function(){
    if (P) return '<div class="event-form skill-form" data-draft-scope="skill">' +
      '<label>What Sofya is told<textarea class="sk-body mono no-tags no-emoji" rows="24" spellcheck="false">' + esc(x.body || '') + '</textarea></label>' + gapsHtml() + noteHtml() + actionsHtml() + '</div>';
    return '<div class="event-form skill-form" data-draft-scope="skill">' +
      '<div class="sk-import"><span>Have the skill already?</span>' +
        '<label class="btn-text">Import a folder<input type="file" class="sk-import-folder" webkitdirectory hidden></label>' +
        '</div>' +
      S.metaHtml(x, isNew) +
      '<label>Instructions (SKILL.md, after its name and description)<textarea class="sk-body mono no-tags" rows="18" spellcheck="false">' + esc(x.body || '') + '</textarea></label>' +
      '<p class="event-form-hint">Point Claude to the other files by their path, e.g. <code>assets/template.html</code>; it opens them only when it needs them.</p>' +
      '<p class="event-form-head sk-files-head">Other files</p><div class="sk-files">' + (x.files || []).map(fileRowHtml).join('') + '</div>' +
      '<div class="sk-file-add"><button type="button" class="btn-text sk-add-empty">+ Add a file</button>' +
        '<label class="btn-text sk-add-upload">+ Add from your computer<input type="file" multiple hidden></label></div>' +
      '<p class="event-form-hint">Text files only (Markdown, HTML, code, …), under about 900 KB in all. Adding a SKILL.md fills in the description and instructions above.</p>' +
      (isNew ? '<label>What changed (optional)<input type="text" class="sk-note" maxlength="300" placeholder="Added the skill"></label>'
        : noteHtml()) + actionsHtml() + '</div>';
    });
  }

  // SKILL.md's text → { description, body }: the front matter's description
  // (plain, quoted, or a folded/literal block), and everything after it.
  function parseSkillMd(text){
    var m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
    if (!m) return { name: '', description: '', body: text };
    var lines = m[1].split(/\r?\n/), description = '';
    var nm = /^name:\s*["']?([^"'\s]*)["']?\s*$/m.exec(m[1]);
    for (var i = 0; i < lines.length; i++) {
      var d = /^description:\s*(.*)$/.exec(lines[i]);
      if (!d) continue;
      var v = d[1].trim();
      if (!v || /^[>|][+-]?$/.test(v)) {
        var block = [];
        while (i + 1 < lines.length && /^(\s+|$)/.test(lines[i + 1]) && lines[i + 1] !== '') block.push(lines[++i].trim());
        description = block.join(v.charAt(0) === '|' ? '\n' : ' ');
      } else if (v.charAt(0) === '"') {
        try { description = JSON.parse(v); } catch (e){ description = v.slice(1, -1); }
      } else if (v.charAt(0) === "'") {
        description = v.slice(1, -1).replace(/''/g, "'");
      } else description = v;
      break;
    }
    return { name: nm ? nm[1] : '', description: description, body: text.slice(m[0].length).replace(/^\s+/, '') };
  }

  function readFiles(form){
    var files = [], seen = {}, error = '';
    Array.prototype.forEach.call(form.querySelectorAll('.sk-file'), function(row){
      var path = row.querySelector('.sk-path').value.trim().replace(/^\.?\/+/, '');
      var content = row.querySelector('.sk-content').value;
      if (!path && !content) return;
      if (!path) error = error || 'Give every file a path.';
      else if (path === 'SKILL.md') error = error || 'SKILL.md is made from the name, description and instructions above.';
      else if (path.split('/').some(function(p){ return !p || p === '.' || p === '..'; }) || /\\/.test(path)) error = error || 'A path like ' + path + ' won’t work; use folders/and/a-name.ext.';
      else if (seen[path]) error = error || 'There are two files called ' + path + '.';
      seen[path] = true;
      files.push({ path: path, content: content });
    });
    return error ? { error: error } : { files: files };
  }

  function bindForm(){
    var form = body.querySelector('.skill-form');
    if (P) return bindSave(form);
    var list = form.querySelector('.sk-files');
    function addRow(f){
      var wrap = document.createElement('div');
      wrap.innerHTML = fileRowHtml(f);
      var row = wrap.firstChild;
      list.appendChild(row);
      return row;
    }
    list.addEventListener('click', function(e){
      var rm = e.target.closest('.sk-remove');
      if (rm) rm.closest('.sk-file').remove();
    });
    form.querySelector('.sk-add-empty').addEventListener('click', function(){ addRow({}).querySelector('.sk-path').focus(); });
    var upload = form.querySelector('.sk-add-upload input');
    upload.addEventListener('change', function(){
      Array.prototype.forEach.call(upload.files, function(file){
        file.text().then(function(text){
          if (text.indexOf('\u0000') !== -1 || text.indexOf('�') !== -1) { S.showError(form, file.name + ' isn’t a text file, so it can’t be added.'); return; }
          // A SKILL.md fills the description and instructions instead of becoming a file.
          if (file.name === 'SKILL.md') { fillSkillMd(text); return; }
          var guess = /\.(md|txt)$/i.test(file.name) ? 'references/' : /\.(py|sh|js|mjs|ts)$/i.test(file.name) ? 'scripts/' : 'assets/';
          addRow({ path: guess + file.name, content: text });
        });
      });
      upload.value = '';
    });

    function fillSkillMd(text){
      var md = parseSkillMd(text);
      var nameInput = form.querySelector('.sk-name');
      if (nameInput && md.name) nameInput.value = md.name;
      if (md.description) form.querySelector('.sk-description').value = md.description;
      form.querySelector('.sk-body').value = md.body;
    }
    // A whole skill: its SKILL.md fills the fields, its other files replace the list.
    function importSkill(promise){
      S.showError(form, '');
      promise.then(function(r){
        var md = r.files.filter(function(f){ return f.path === 'SKILL.md'; })[0];
        if (!md) { S.showError(form, 'There’s no SKILL.md in it, so it isn’t a skill.'); return; }
        fillSkillMd(md.content);
        var nameInput = form.querySelector('.sk-name');
        if (nameInput && !nameInput.value && r.folder) nameInput.value = r.folder;
        list.innerHTML = '';
        r.files.forEach(function(f){ if (f.path !== 'SKILL.md') addRow(f); });
        if (r.skipped.length) S.showError(form, 'Left out, as they aren’t text files: ' + r.skipped.join(', ') + '.');
      }).catch(function(err){
        console.error('[BOLD Skills] importing a skill failed', err);
        S.showError(form, 'Couldn’t read that folder — try again.');
      });
    }
    var folderInput = form.querySelector('.sk-import-folder');
    folderInput.addEventListener('change', function(){ if (folderInput.files.length) importSkill(SkillImport.fromFolder(folderInput.files)); folderInput.value = ''; });

    bindSave(form);
  }
  function bindSave(form){
    form.querySelector('.ev-cancel').addEventListener('click', function(){
      if (isNew) { location.href = 'skills.html'; return; }
      editing = false; history.replaceState(null, '', location.pathname + location.search); render(); });
    var asDraft = false;
    var dr = form.querySelector('.sk-draft');
    if (dr) dr.addEventListener('click', function(){ asDraft = true; form.querySelector('.ev-save').click(); asDraft = false; });
    form.querySelector('.ev-save').addEventListener('click', function(){
      var draftIt = asDraft;
      var r = P ? { fields: { title: x.title || P.title, description: x.description || P.what } } : S.readMeta(form, isNew);
      if (r.error) { S.showError(form, r.error); return; }
      var wrong = P && BoldPrompts.issue(name, form.querySelector('.sk-body').value);
      if (wrong) { S.showError(form, wrong); return; }
      var f = P ? { files: x.files || [] } : readFiles(form);
      if (f.error) { S.showError(form, f.error); return; }
      var fields = Object.assign(r.fields, { body: form.querySelector('.sk-body').value, files: f.files,
        changeNote: form.querySelector('.sk-note').value.trim(), updatedAt: Date.now(), updatedBy: me.email });
      if (new Blob([JSON.stringify(fields)]).size > MAX_SIZE) { S.showError(form, 'That’s too much text for one skill — keep it under about 900 KB.'); return; }
      var save = form.querySelector('.ev-save');
      save.disabled = true;
      var failed = function(err){
        if (err && err.cancelled) { save.disabled = false; return; }
        console.error('[BOLD Skills] saving the skill failed', err);
        S.showError(form, err && err.code === 'functions/invalid-argument' ? err.message : 'Couldn’t save — try again.');
        save.disabled = false;
      };
      if (isNew) {
        var newRef = db.collection('skills').doc(fields.name);
        newRef.get().then(function(snap){
          if (snap.exists) { S.showError(form, 'There’s already a skill called ' + fields.name + '.'); save.disabled = false; return; }
          return newRef.set(Object.assign(fields, { createdAt: fields.updatedAt, createdBy: me.email })).then(function(){
            location.replace('skill.html?skill=' + encodeURIComponent(fields.name));
          });
        }).catch(failed);
        return;
      }
      // A change to an existing skill is a commit on a branch (BOLD.commit; the server writes it).
      var note = fields.changeNote;
      if (!note) { S.showError(form, 'Say what you changed and why, for whoever reviews it.'); save.disabled = false; return; }
      var after = content(fields), now = withShown(function(){ return content(x); });
      if (JSON.stringify(after) === JSON.stringify(now)) { editing = false; render(); return; }
      var kind = branchQ() && branchQ().kind === 'new' ? 'new' : 'skill';
      BOLD.commit({ collection: 'skills', slug: name }, { kind: kind, before: now, after: after, note: note }, { draft: draftIt }).then(function(r){
        editing = false; notice = r.opened && draftIt ? 'Saved as a draft. You’re on it now: mark it ready for review on its page.'
          : r.opened ? 'Proposed. You’re on it now: what you change is added to it, until you go back to main.' : 'Committed.';
        history.replaceState(null, '', location.pathname + location.search); render();
        window.scrollTo(0, 0);
      }).catch(failed);
    });
  }

  function drawHistory(){
    var on = !!x && !isNew && !editing;
    historyWrap.hidden = !on;
    if (!on || histPanel) return;
    histPanel = BoldHistory.mount(document.getElementById('skillHistory'), {
      ref: ref,
      fields: { title: 'Title', description: 'Description', body: P ? 'What Sofya is told' : 'Instructions (SKILL.md)', files: 'File' },
      canRestore: function(){ return fullWrite && !(P && P.locked); },
      restore: function(v){
        var back = {};
        CONTENT.forEach(function(k){ back[k] = v.data[k] !== undefined ? v.data[k] : (k === 'files' ? [] : ''); });
        return ref.update(Object.assign(back, { changeNote: 'Restored the version of ' + BoldHistory.when(v.at), updatedAt: Date.now(), updatedBy: me.email }));
      },
    });
  }

  function render(){
    if (!loaded) return;
    if (historyWrap) drawHistory();
    if (isNew) {
      document.title = 'New agent skill | BOLD Lab';
      body.innerHTML = '<div class="hero">' + BACK + '<div><span class="eyebrow">Agent skill</span></div><h1>New agent skill</h1>' +
        (fullWrite ? '' : '<p class="hero-note">' + S.NOT_PI + '.</p>') + '</div>' + (fullWrite ? '<main>' + formHtml() + '</main>' : '');
      if (fullWrite) bindForm();
      return;
    }
    var newQ = proposals.filter(function(q){ return q.kind === 'new'; })[0];
    if (!x && P) {
      document.title = P.title + ' | BOLD Lab';
      body.innerHTML = '<div class="hero">' + BACK + EYEBROW + heading() + '<p class="hero-note">' + esc(P.what) + '</p><p class="event-form-hint">It’s put here the first time Sofya uses its prompts.</p></div>';
      return;
    }
    if (!x && !newQ) {
      document.title = 'Agent skill not found | BOLD Lab';
      body.innerHTML = '<div class="hero">' + BACK + '<h1>Agent skill not found</h1><p class="hero-note">It may have been deleted.</p></div>';
      return;
    }
    if (!x) {
      // Proposed, not yet accepted: its proposal is the page.
      var p = newQ.after || {};
      document.title = (p.title || name) + ' | BOLD Lab';
      body.innerHTML = '<div class="hero">' + BACK + '<div><span class="eyebrow">Agent skill · proposed</span></div><h1>' + esc(p.title || name) + '</h1>' +
        '<p class="skill-name"><code>' + esc(name) + '</code></p><p class="hero-note">' + esc(p.description || '') + '</p></div>' +
        '<main>' + proposalsHtml() + '</main>';
      return;
    }
    document.title = (P ? P.title : x.title || x.name) + ' | BOLD Lab';
    var head = '<div class="hero">' + BACK + EYEBROW + heading();
    if (editing) {
      body.innerHTML = head + '</div><main>' + formHtml() + '</main>';
      bindForm();
      return;
    }
    // On a branch that changes it: shown as proposed, with no controls but the way back.
    var bq = branchQ(), qsHtml = proposalsHtml();   // measured against the skill as it is
    withShown(function(){
      body.innerHTML = '<div class="hero">' + BACK + EYEBROW + heading() + '<p class="hero-note">' + esc(P ? P.what : x.description || '') + '</p>' +
        (notice ? '<p class="event-form-hint sk-notice">' + esc(notice) + '</p>' : '') + branchHtml() + controls() + '</div>' +
        '<main>' + qsHtml + (P ? promptHtml() : installHtml() + filesHtml()) + '</main>';
    });
    var ed = body.querySelector('.sk-edit');
    if (ed) ed.addEventListener('click', function(){ notice = ''; editing = true; render(); });
    var del = body.querySelector('.sk-delete');
    if (del) del.addEventListener('click', function(){
      if (!fullWrite || !window.confirm('Delete the skill “' + (x.title || x.name) + '” for good? Anyone who installed it keeps their copy.')) return;
      // Stamp who's deleting it first: the history credits the last updatedBy.
      ref.update({ updatedBy: me.email, updatedAt: Date.now(), changeNote: '' }).then(function(){ return ref.delete(); })
        .then(function(){ location.href = 'skills.html'; }).catch(function(err){
        console.error('[BOLD Skills] deleting the skill failed', err);
        window.alert('Couldn’t delete the skill — try again.');
      });
    });
    if (!P) body.querySelector('.skill-files').addEventListener('click', function(e){
      var pv = e.target.closest('.sk-preview');
      if (pv) {
        var f = withShown(function(){ return allFiles().filter(function(f){ return f.path === pv.getAttribute('data-path'); })[0]; });
        if (f) window.open(URL.createObjectURL(new Blob([f.content], { type: 'text/html' })), '_blank');
        return;
      }
      var b = e.target.closest('.skill-file-name');
      if (!b) return;
      var p = b.getAttribute('data-path');
      open = open === p ? '' : p;
      var y = window.scrollY;
      render();
      window.scrollTo(0, y);
    });
  }

  var unsubscribe = null, unsubQ = null, signIns = 0;
  if (isNew) {
    x = { name: '', title: '', description: '', body: '', files: [] };
    BOLD.onUser(function(user){
      var mine = ++signIns;
      me = user ? { email: user.email || '' } : null;
      if (user) S.access(function(ok){ if (mine === signIns) { fullWrite = ok; loaded = true; render(); } });
    });
    return;
  }
  if (!ref) { loaded = true; render(); return; }
  BOLD.onUser(function(user){
    var mine = ++signIns;
    if (unsubscribe) { unsubscribe(); unsubscribe = null; }
    me = user ? { email: user.email || '', name: user.displayName || user.email || '' } : null;
    fullWrite = false;
    if (!user) return;
    if (unsubQ) { unsubQ(); unsubQ = null; }
    unsubQ = ref.collection('proposals').where('status', 'in', ['open', 'draft']).onSnapshot(function(snap){
      proposals = snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); }).sort(function(a, b){ return a.at - b.at; });
      if (!(editing && body.querySelector('.skill-form'))) render();
    }, function(err){ console.error('[BOLD Skills] loading proposed changes failed', err); });
    S.access(function(ok){ if (mine === signIns) { fullWrite = ok; render(); } });
    unsubscribe = ref.onSnapshot(function(snap){
      loaded = true;
      // Don't redraw over a form being filled in.
      var wasEditing = editing && body.querySelector('.skill-form');
      x = snap.exists ? Object.assign({}, snap.data(), { name: name }) : null;
      if (!wasEditing) render();
    }, function(err){
      console.error('[BOLD Skills] loading the skill failed', err);
      loaded = true; x = null; render();
    });
  });
})();
