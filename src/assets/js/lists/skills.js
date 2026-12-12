// The skills' own (functions/collections.js): how to install one, and its package as Claude loads it (SKILL.md, made from its
// name, description and instructions, then its files; served as a .zip by skillPackage, functions/index.js); in its form, a
// whole skill imported from a folder (skill-import.js), or from its SKILL.md.
(function(){
  var esc = BOLD.escapeHtml, PACKAGE = 'https://europe-west2-bold-d7ff2.cloudfunctions.net/skillPackage?skill=';
  function day(t){ return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function installCommand(name){ var zip = '/tmp/' + name + '.zip'; return 'curl -sL "' + PACKAGE + encodeURIComponent(name) + '" -o ' + zip + ' && unzip -o ' + zip + ' -d ~/.claude/skills'; }
  function skillMd(x){ return '---\nname: ' + x.id + '\ndescription: ' + JSON.stringify(x.description || '') + '\n---\n\n' + String(x.body || '').replace(/^\s+/, ''); }

  // SKILL.md's text → { name, description, body }: the front matter's description (plain, quoted, or a folded/literal
  // block), and everything after it.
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
  function fill(form, text){
    var md = parseSkillMd(text), id = form.querySelector('.li-id');
    if (id && md.name) id.value = md.name;
    if (md.description) form.querySelector('[data-key="description"]').value = md.description;
    form.querySelector('[data-key="body"]').value = md.body;
  }
  BoldLists.extend('skills', {
    meta: function(row){ var n = (row.data.files || []).length; return [row.id, n && n + ' file' + (n > 1 ? 's' : ''), row.data.updatedAt && 'updated ' + day(row.data.updatedAt)].filter(Boolean).join(' · '); },
    check: function(v){ return v.files.some(function(f){ return f.path === 'SKILL.md'; }) ? 'SKILL.md is made from its name, description and instructions.' : ''; },
    form: function(form){
      var bar = document.createElement('div');
      bar.className = 'sk-import'; bar.innerHTML = '<span>Have the skill already?</span><label class="btn-text">Import a folder<input type="file" webkitdirectory hidden></label>';
      form.insertBefore(bar, form.firstChild);
      form.boldFile = function(file, text){ if (file.name !== 'SKILL.md') return false; fill(form, text); return true; };
      var pick = bar.querySelector('input');
      // A whole skill: its SKILL.md fills the fields, its other files replace the list.
      pick.addEventListener('change', function(){
        if (!pick.files.length) return;
        BoldFilesField.oops(form, '');
        SkillImport.fromFolder(pick.files).then(function(r){
          var md = r.files.filter(function(f){ return f.path === 'SKILL.md'; })[0], id = form.querySelector('.li-id');
          if (!md) { BoldFilesField.oops(form, 'There’s no SKILL.md in it, so it isn’t a skill.'); return; }
          fill(form, md.content);
          if (id && !id.value && r.folder) id.value = r.folder;
          BoldFilesField.set(form, r.files.filter(function(f){ return f !== md; }));
          if (r.skipped.length) BoldFilesField.oops(form, 'Left out, as they aren’t text files: ' + r.skipped.join(', ') + '.');
        }).catch(function(err){ console.error('[BOLD Skills] importing a skill failed', err); BoldFilesField.oops(form, 'Couldn’t read that folder. Try again.'); });
        pick.value = '';
      });
    },
    sections: [
      { id: 'install', title: 'Install', show: function(x){ return !!x.createdAt; }, draw: function(el, x){ if (!el.firstChild) el.innerHTML = '<div class="proj-group"><h3>Install</h3>' + BOLD.copyBoxHtml(installCommand(x.id)) + '</div>'; } },
      { id: 'content', title: 'Content', draw: function(el, x){
        if (!el.firstChild) el.innerHTML = '<div class="proj-group"><h3>Content</h3><div></div></div>';
        BoldFilesField.view(el.querySelector('.proj-group > div'), x.id, [{ path: 'SKILL.md', content: skillMd(x) }].concat((x.files || []).slice().sort(function(a, b){ return a.path.localeCompare(b.path); })));
      } },
    ],
  });
})();
