// What a row of Events says: a series, how often it is and its next occurrence (or its last); a one-off event, when and where.
(function(){
  var E = window.BoldEvents;
  function cadence(c){
    c = c || { every: 1, unit: 'month' };
    return c.unit === 'month' && c.every === 12 ? 'Every year' : 'Every ' + (c.every > 1 ? c.every + ' ' + c.unit + 's' : c.unit);
  }
  BoldLists.extend('events', {
    meta: function(row, ctx){
      var x = row.data;
      if (row.store === 'events') return E.when(x.startDate, x.endDate) + (x.place ? ' · ' + x.place : '');
      if (x.kind !== 'editions') return meetingTextLocal(x.meeting, ' · London time');
      var eds = (ctx.all.events || []).filter(function(e){ return e.series === row.id && e.startDate && (x.page !== 'group-meetings.html' || e.status !== 'skipped'); })
        .sort(function(a, b){ return a.startDate < b.startDate ? -1 : 1; });
      var next = eds.filter(function(e){ return !E.isPast(e); })[0], last = eds[eds.length - 1];
      return cadence(x.cadence) + (next ? ' · next: ' + E.when(next.startDate, next.endDate) + (next.place ? ', ' + next.place : '') : last ? ' · last: ' + E.when(last.startDate, last.endDate) : '');
    },
    badges: function(row){ return row.data.pausedAt ? ['Paused'] : []; },
  });
})();
