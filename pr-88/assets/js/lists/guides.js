// What a row of How to says: how many proposed changes wait on the guide, and its open comment threads.
(function(){
  var pending = {}, talk = {}, asked = {};
  function n(k, one){ return k ? k + ' ' + one + (k === 1 ? '' : 's') : ''; }
  BoldLists.extend('guides', {
    meta: function(row){ return [n(pending[row.id], 'proposed change'), n(talk[row.id], 'comment')].filter(Boolean).join(' · '); },
    loaded: function(db, rows, redraw){
      rows.forEach(function(r){
        if (asked[r.id]) return;
        asked[r.id] = true;
        var ref = db.collection('guides').doc(r.id);
        ref.collection('proposals').where('status', '==', 'open').get().then(function(s){ pending[r.id] = s.size; redraw(); })
          .catch(function(err){ console.error('[BOLD Guides] counting proposed changes failed', err); });
        ref.collection('comments').get().then(function(s){
          talk[r.id] = s.docs.filter(function(d){ var c = d.data(); return !c.parent && !c.resolved; }).length; redraw();
        }).catch(function(err){ console.error('[BOLD Guides] counting comments failed', err); });
      });
    },
  });
})();
