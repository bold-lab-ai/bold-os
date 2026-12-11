// Someone's role and hours a week on each project, for the Projects tab of their page (person.js)
// and of your own profile (profile.js): projectWorkspaces/{id}/commitments/{email}.
window.BoldProjectRoles = (function(){
  function text(c){
    return c ? c.roles.join(', ') + ' · ' + c.hoursPerWeek + ' h/week' : 'No role yet';
  }
  function read(db, pid, email){
    return db.collection('projectWorkspaces').doc(pid).collection('commitments').doc(email).get()
      .then(function(d){ return d.exists ? d.data() : null; });
  }
  // The line under each title, filled in when it's read: `rows` is [{ pid, el }].
  function fill(db, email, rows){
    rows.forEach(function(r){
      read(db, r.pid, email).then(function(c){ r.el.textContent = text(c); })
        .catch(function(err){ console.error('[BOLD Lab] loading a project role failed', err); r.el.textContent = 'Couldn’t load the role'; });
    });
  }
  // A card's project id, by its workspace (a project at several venues is several cards).
  function pids(docs){
    var out = {};
    docs.forEach(function(d){
      var w = d.data();
      [w.cardId].concat((w.venues || []).map(function(v){ return v.cardId; })).forEach(function(id){ if (id) out[id] = d.id; });
    });
    return out;
  }
  return { fill: fill, pids: pids };
})();
