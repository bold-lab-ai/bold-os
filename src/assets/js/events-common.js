// Events added on the site — events/{slug} in Firestore: { slug, title,
// startDate, endDate ('YYYY-MM-DD'), place, description, hidden, createdAt,
// createdBy, updatedAt, updatedBy }; `hidden` (a new event starts hidden):
// only PIs/admins and whoever added it can read it until they release it.
// Adding one is for the Events page's Edit level (BOLDiquette › Who can see what);
// whoever added it edits and deletes it, PIs/admins any (firestore.rules). Shared by the events page (the list, "+ Add an event")
// and an added event's page (event.html?event=<slug>, Edit, Delete).
window.BoldEvents = (function(){
  var esc = BOLD.escapeHtml;
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  // What releasing or hiding an event sets off, for its warning (BOLD.confirmAction, always
  // shown): Google Calendar invites its group (and its series' organisers) to its days
  // while it's to come (functions/series.js syncOccurrence).
  function visibilityEffects(x, hide){
    var invites = x.inviteGroup && x.inviteGroup !== 'none' && !isPast(x);
    return hide
      ? ['Hide it from the lab on Events and the Calendar'].concat(invites ? ['Cancel its Google Calendar invitation: Google emails ' + inviteText(x.inviteGroup) + ' the cancellation'] : [])
      : (invites ? ['Send a Google Calendar invitation to ' + inviteText(x.inviteGroup) + ' for its days: Google emails each of them'] : []).concat(['Show it to the lab on Events and the Calendar']).concat(x.probation && !x.probation.until ? ['Start its 7 days on probation, and tell the PIs and admins'] : []);
  }

  function parts(d){ var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null; }

  // '2026-10-05', '2026-10-10' → '5–10 October 2026'; across months or years, both in full.
  function when(start, end){
    var a = parts(start), b = parts(end) || a;
    if (!a) return '';
    var full = function(p){ return p.d + ' ' + MONTHS[p.m] + ' ' + p.y; };
    if (start === (end || start)) return full(a);
    if (a.y === b.y && a.m === b.m) return a.d + '–' + full(b);
    if (a.y === b.y) return a.d + ' ' + MONTHS[a.m] + ' – ' + full(b);
    return full(a) + ' – ' + full(b);
  }

  function today(){
    var t = new Date();
    return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
  }
  function isPast(x){ return (x.endDate || x.startDate) < today(); }

  // Who gets a Google Calendar invitation to an occurrence of an event series
  // (`inviteGroup`: functions/series.js syncOccurrence): a group and those above it, or nobody.
  var INVITE_GROUPS = [['exec', 'BOLD-exec'], ['staff', 'BOLD-staff and above'], ['internal', 'BOLD-internal and above'],
    ['associate', 'BOLD-associate and above'], ['everyone', 'Everyone in BOLD'], ['none', 'Nobody']];
  function inviteText(g){ return (INVITE_GROUPS.filter(function(o){ return o[0] === g; })[0] || INVITE_GROUPS[5])[1]; }
  function inviteSelectHtml(cls, value, why){
    return '<label>Google Calendar invites<select class="' + cls + '"' + (why ? ' disabled title="' + esc(why) + '"' : '') + '>' +
      INVITE_GROUPS.map(function(o){ return '<option value="' + o[0] + '"' + (o[0] === (value || 'none') ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>';
  }

  // Who sees an event or an event series (`visibleTo`; functions/access.js VISIBILITY, 2026-11-02): a
  // group and those above it, or anyone, even signed out. Without one, BOLD-internal and above.
  var VISIBLE = [['public', 'Anyone, even signed out'], ['everyone', 'Everyone signed in'], ['associate', 'BOLD-associate and above'],
    ['internal', 'BOLD-internal and above'], ['staff', 'BOLD-staff and above'], ['exec', 'BOLD-exec']];
  function visibleText(v){ return (VISIBLE.filter(function(o){ return o[0] === (v || 'internal'); })[0] || VISIBLE[3])[1]; }
  function visibleSelectHtml(cls, value, why){
    return '<label>Who can see it<select class="' + cls + '"' + (why ? ' disabled title="' + esc(why) + '"' : '') + '>' +
      VISIBLE.map(function(o){ return '<option value="' + o[0] + '"' + (o[0] === (value || 'internal') ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>';
  }

  // Whether the signed-in user is a PI/admin (getMyAccess); cb(bool).
  function access(cb){
    firebase.app().functions('europe-west2').httpsCallable('getMyAccess')().then(function(r){
      cb(!!(r.data && r.data.fullWrite));
    }).catch(function(err){ console.error('[BOLD Events] access check failed', err); cb(false); });
  }

  return { when: when, isPast: isPast, access: access, visibilityEffects: visibilityEffects,
    INVITE_GROUPS: INVITE_GROUPS, inviteText: inviteText, inviteSelectHtml: inviteSelectHtml, visibleText: visibleText, visibleSelectHtml: visibleSelectHtml };
})();
