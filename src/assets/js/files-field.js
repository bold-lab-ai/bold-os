// A `files` field of an item (functions/collections.js): text files kept with it, each at a path of its own (a skill's). Their rows in
// its form (pages/list-item.js), and a list of them to open, on its page. BoldFilesField.html([{ path, content }]) → the rows;
// .bind(form); .read(el) → [{ path, content }]; .set(form, files); .view(el, name, files): name is the folder shown before their paths.
window.BoldFilesField = (function(){
  var esc = BOLD.escapeHtml;
  function rowHtml(f){
    return '<div class="sk-file" data-draft-scope="file:' + esc(f.path || 'new') + '"><div class="sk-file-head"><input type="text" class="sk-path" value="' + esc(f.path || '') + '" placeholder="references/style.md" aria-label="Its path" spellcheck="false">' +
      '<button type="button" class="btn-text danger sk-remove">Remove</button></div><textarea class="sk-content no-tags no-emoji" rows="8" aria-label="Its text" spellcheck="false">' + esc(f.content || '') + '</textarea></div>';
  }
  function html(files){
    return '<div class="sk-files">' + files.map(rowHtml).join('') + '</div><div class="sk-file-add"><button type="button" class="btn-text sk-add-empty">+ Add a file</button>' +
      '<label class="btn-text">+ Add from your computer<input type="file" class="sk-upload" multiple hidden></label></div>';
  }
  function add(form, f){ var w = document.createElement('div'), list = form.querySelector('.sk-files'); w.innerHTML = rowHtml(f); return list.appendChild(w.firstChild); }
  function read(el){ return Array.prototype.map.call(el.querySelectorAll('.sk-file'), function(r){ return { path: r.querySelector('.sk-path').value.trim(), content: r.querySelector('.sk-content').value }; }).filter(function(f){ return f.path || f.content; }); }
  function set(form, files){ form.querySelector('.sk-files').innerHTML = files.map(rowHtml).join(''); }
  function oops(form, text){ var e = form.querySelector('.ev-error'); e.textContent = text; e.hidden = !text; }
  // form.boldFile(file, text) → true if it took the file itself (a skill's SKILL.md fills its fields).
  function bind(form){
    var up = form.querySelector('.sk-upload');
    if (!up) return;
    form.addEventListener('click', function(e){
      if (e.target.closest('.sk-remove')) e.target.closest('.sk-file').remove();
      else if (e.target.closest('.sk-add-empty')) add(form, {}).querySelector('.sk-path').focus();
    });
    up.addEventListener('change', function(){
      Array.prototype.forEach.call(up.files, function(file){
        file.text().then(function(text){
          if (text.indexOf('\u0000') !== -1 || text.indexOf('�') !== -1) { oops(form, file.name + ' isn’t a text file, so it can’t be added.'); return; }
          if (form.boldFile && form.boldFile(file, text)) return;
          add(form, { path: (/\.(md|txt)$/i.test(file.name) ? 'references/' : /\.(py|sh|js|mjs|ts)$/i.test(file.name) ? 'scripts/' : 'assets/') + file.name, content: text });
        });
      });
      up.value = '';
    });
  }
  function size(s){ var n = new Blob([s]).size; return n < 1024 ? n + ' B' : (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB'; }
  // The files, one open at a time (the first, until another is); an HTML one can be previewed.
  function view(el, name, files){
    var key = JSON.stringify(files);
    if (el.boldFiles === key) return;
    el.boldFiles = key;
    if (el.boldOpen === undefined) el.boldOpen = (files[0] || {}).path;
    var draw = function(){
      el.innerHTML = '<ul class="skill-files">' + files.map(function(f){
        var on = f.path === el.boldOpen, p = esc(f.path);
        return '<li class="skill-file' + (on ? ' is-open' : '') + '"><div class="skill-file-head"><button type="button" class="skill-file-name" data-use="file" data-path="' + p + '" aria-expanded="' + on + '">' + esc(name + '/') + p + '</button>' +
          '<span class="skill-file-size">' + size(f.content) + '</span>' + (/\.html?$/i.test(f.path) ? '<button type="button" class="btn-text sk-preview" data-use="file" data-path="' + p + '">Preview</button>' : '') + '</div>' +
          (on ? '<pre class="skill-file-body"><code>' + esc(f.content) + '</code></pre>' : '') + '</li>';
      }).join('') + '</ul>';
    };
    el.onclick = function(e){
      var b = e.target.closest('[data-path]'), f = b && files.filter(function(x){ return x.path === b.getAttribute('data-path'); })[0];
      if (!f) return;
      if (b.classList.contains('sk-preview')) { window.open(URL.createObjectURL(new Blob([f.content], { type: 'text/html' })), '_blank'); return; }
      el.boldOpen = el.boldOpen === f.path ? '' : f.path; draw();
    };
    draw();
  }
  return { html: html, bind: bind, read: read, set: set, view: view, oops: oops };
})();
