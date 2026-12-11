// An AI agent's page (agent.html?id=sofya, linked from People › Agents): who it is, what it reads, how to ask it.
// PIs and admins edit it here: its name, photo, description and model, and whether it's on (agents/{id}, agents.js).
(function(){
  var esc = BOLD.escapeHtml, root = document.getElementById('agent');
  if (!root || !BOLD.agents || !BOLD.getAuth()) return;
  var id = new URLSearchParams(location.search).get('id') || '', editing = false, me = null, photo = null;

  function head(a){
    document.title = a.name + ' | BOLD Lab';
    document.getElementById('agentName').textContent = a.name;
    BOLD.photo.mount(document.getElementById('agentPhoto'), 'agent:' + a.id, a.name);
  }
  function reads(a){
    return a.external ? 'The thread it’s tagged in, and the pages everyone in BOLD can see. Not Internal Review.' : 'The thread it’s tagged in, and whatever the person tagging it can see.';
  }
  function row(k, v){ return '<div class="fact"><dt>' + k + '</dt><dd>' + v + '</dd></div>'; }
  function view(a){
    var st = BOLD.agents.status(a);
    return '<dl class="facts">' +
      row('What', 'AI agent' + (st ? ' <span class="badge">' + st + '</span>' : '')) +
      row('By', esc(a.maker)) + row('About', esc(a.about)) + row('Reads', esc(reads(a))) + row('Model', esc(a.model)) +
      row('Ask it', st ? 'Not yet.' : 'Type @' + esc(a.name) + ' in a conversation or a comment. It answers there.') + '</dl>' +
      (BOLD.isFullWrite() ? '<div class="gh-actions"><button type="button" class="btn-box ag-edit">Edit</button>' + (a.ready ? '' : '<a class="btn-box" href="settings.html#bold-agent">Add its API key</a>') + '</div>' : '');
  }
  function form(a){
    var shown = photo === null ? a.photo : photo;
    return '<form class="event-form join-form ag-form" novalidate>' +
      '<label>Name<input type="text" name="name" maxlength="40" required value="' + esc(a.name) + '"></label>' +
      '<label>About<textarea name="about" class="no-tags" rows="3" maxlength="1000">' + esc(a.about) + '</textarea></label>' +
      (a.modelFixed ? '' : '<label>Model<input type="text" name="model" maxlength="100" spellcheck="false" value="' + esc(a.model) + '"></label>') +
      '<label>Photo<input type="file" name="photo" accept="image/png,image/jpeg,image/webp"></label>' +
      (shown ? '<p><img class="ag-preview" src="' + esc(shown) + '" alt=""> <button type="button" class="btn-text danger ag-nophoto">Remove photo</button></p>' : '') +
      '<label class="jn-check"><input type="checkbox" name="on"' + (a.off ? '' : ' checked') + '> <span>On: people can tag it, and it writes letters and builds cards where it’s chosen to</span></label>' +
      '<p class="ev-error" role="alert" hidden></p>' +
      '<div class="event-form-actions"><button type="submit" class="ev-save">Save</button><button type="button" class="ag-cancel">Cancel</button></div></form>';
  }
  function render(){
    var a = BOLD.agents.get(id);
    if (!a) { root.innerHTML = '<p class="proj-msg">No such agent.</p>'; return; }
    head(a);
    root.innerHTML = editing ? form(a) : view(a);
  }
  // A photo, square and small enough to keep with the agent.
  function shrink(file){
    return new Promise(function(resolve, reject){
      var img = new Image(), url = URL.createObjectURL(file);
      img.onerror = function(){ URL.revokeObjectURL(url); reject(new Error('That isn’t an image.')); };
      img.onload = function(){
        var side = Math.min(img.width, img.height), c = document.createElement('canvas'), g = c.getContext('2d');
        c.width = c.height = 256;
        g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256);
        g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.85));
      };
      img.src = url;
    });
  }
  function fail(msg){ var e = root.querySelector('.ev-error'); if (e) { e.textContent = msg; e.hidden = false; } }
  // What's typed is kept when the photo changes: only the preview's line is redrawn.
  function keepTyped(fn){
    var f = root.querySelector('.ag-form'), was = {};
    ['name', 'about', 'model'].forEach(function(k){ if (f.elements[k]) was[k] = f.elements[k].value; });
    var on = f.elements.on.checked;
    fn(); render();
    f = root.querySelector('.ag-form');
    Object.keys(was).forEach(function(k){ f.elements[k].value = was[k]; });
    f.elements.on.checked = on;
  }
  root.addEventListener('click', function(e){
    if (e.target.closest('.ag-edit')) { editing = true; photo = null; render(); root.querySelector('[name=name]').focus(); }
    else if (e.target.closest('.ag-cancel')) { editing = false; photo = null; render(); }
    else if (e.target.closest('.ag-nophoto')) keepTyped(function(){ photo = ''; });
  });
  root.addEventListener('change', function(e){
    if (e.target.name !== 'photo' || !e.target.files[0]) return;
    shrink(e.target.files[0]).then(function(url){ keepTyped(function(){ photo = url; }); }, function(err){ fail(err.message); });
  });
  root.addEventListener('submit', function(e){
    e.preventDefault();
    var f = e.target, a = BOLD.agents.get(id), name = f.elements.name.value.trim();
    if (!name) return fail('It needs a name.');
    var d = { name: name, about: f.elements.about.value.trim(), off: !f.elements.on.checked, updatedBy: me, updatedAt: Date.now() };
    if (f.elements.model) d.model = f.elements.model.value.trim();
    if (photo !== null) d.photo = photo;
    var effects = ['Change ' + a.name + ' for everyone'];
    if (d.off && !a.off) effects.push('Turn it off: nobody can tag it, and it writes no letters');
    BOLD.confirmAction({ title: 'Save ' + a.name + '?', go: 'Save', effects: effects }).then(function(ok){
      if (!ok) return;
      f.querySelector('.ev-save').disabled = true;
      return firebase.firestore(BOLD.getApp()).collection('agents').doc(id).set(d, { merge: true }).then(function(){ editing = false; photo = null; render(); });
    }).catch(function(err){ console.error('[BOLD Agents] saving failed', err); f.querySelector('.ev-save').disabled = false; fail('Couldn’t save it — try again.'); });
  });
  BOLD.onUser(function(u){ me = u && u.email ? u.email.toLowerCase() : null; if (u && !editing) render(); });
  BOLD.agents.onChange(function(){ if (!editing) render(); });
  BOLD.onAccess(function(){ if (!editing) render(); });
})();
