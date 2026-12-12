// The Service desk's own (functions/collections.js): what a card's row says it opens or holds.
(function(){
  function size(n){ return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  BoldLists.extend('service-desk', { meta: function(row){
    var d = row.data;
    return d.file && d.file.path ? d.file.name + ' · ' + size(d.file.size || 0) : /^https:/.test(d.href || '') ? d.href.replace(/^https:\/\//, '').split('/')[0] : d.href || d.about ? '' : 'Not available yet';
  } });
})();
