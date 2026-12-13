// series.html: a series with no page of its own (series.js), or ?new, the form to add any event. One shown by its occurrences
// opens the next one's page, or stays here, to schedule the first, until it has any; one with a page of its own (the
// Festival's, Collaboration week's, the group meetings' rota) opens that. ?edit (or #edit-series), with its form open.
(function(){
  var body = document.getElementById('seriesBody');
  if (!body || !BOLD.getAuth()) return;
  var params = new URLSearchParams(location.search), id = params.get('series') || '', hash = params.has('edit') || location.hash === '#edit-series' ? '#edit-series' : '', done = false;
  if (params.has('new')) { BoldSeries.mount({ body: body, isNew: true }); return; }
  function show(){ if (hash) history.replaceState(null, '', location.pathname + '?series=' + encodeURIComponent(id) + hash); BoldSeries.mount({ body: body, id: id }); }
  BOLD.onUser(function(user){
    if (!user || done) return;
    done = true;
    if (!/^[a-z0-9-]{1,80}$/.test(id)) { show(); return; }
    firebase.firestore(BOLD.getApp()).collection('eventSeries').doc(id).get().then(function(d){
      var s = d.exists ? d.data() : null;
      if (s && /^[a-z0-9-]+\.html$/.test(s.page || '')) location.replace(s.page + hash);
      else if (s && s.kind === 'editions') SeriesEditions.mount(id, '', false, { none: show, hash: hash });
      else show();
    }, show);
  });
})();
