// An item's own page (pages/collection-items.njk), for every collection without one built for it: <page>?id=<id>, or ?new, the
// form to add one. All of it is the shared item (item.js).
(function(){
  var body = document.getElementById('listItem');
  if (!body || !BOLD.getAuth()) return;
  var def = BoldCollections.get(body.getAttribute('data-list')), params = new URLSearchParams(location.search);
  BoldItem.mount({ body: body, store: def.stores[0].store, id: params.get(def.param || 'id') || '', isNew: params.has('new') });
})();
