// profile.html's "Your details": the signed-in member's record
// (members/{email}), made when a PI approved their request to join (join.html)
// or added here, and theirs to edit (firestore.rules). The record is the one source
// of these details: their Slack profile's fields (profile.js, BOLD.slackFields) only
// fill the form the first time (SLACK_SAME), and aren't shown.
(function(){
  var esc = BOLD.escapeHtml;
  var shownContact = '';   // the point of contact the form opened with
  var box = document.getElementById('memberDetails');
  if (!box || !BOLD.getAuth()) return;
  var db;
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){ return; }
  // editing: the row being edited (join-common.js ROWS), 'all' for the whole form (no record yet), or false.
  var me = null, rec = undefined, opt = null, editing = false, unsub = null;
  var partnerships = null;
  // Their names; a person's own funding shows by its id until (or unless) they're read.
  BOLD.onAccess(function(){
    if (partnerships || !BOLD.can('partnerships', 'view')) return;
    db.collection('partnerships').get().then(function(snap){
      partnerships = snap.docs.map(function(d){ return Object.assign({}, d.data(), { id: d.id }); });
      if (!editing) render();
    }).catch(function(e){ console.warn('[BOLD Lab] reading the partnerships failed', e); });
  });

  function fundingHtml(){
    if (!BOLD.can('partnerships', 'view')) return '';
    var ids = (rec && Array.isArray(rec.fundingSources)) ? rec.fundingSources : [];
    var byId = {};
    (partnerships || []).forEach(function(p){ if (p && p.id) byId[p.id] = p; });
    var names = ids.map(function(id){
      var p = byId[id];
      return p ? p.name + (p.ack && p.ack.grantId ? ' [' + p.ack.grantId + ']' : '') : id;
    });
    var list = names.length ? names.map(esc).join(' · ') : '<span class="proj-msg" style="margin:0">None selected</span>';
    return '<div class="fact"><dt>Funding sources</dt><dd>' + list +
      ' <a class="btn-text" href="partnerships.html#mine">Manage on Partnerships</a></dd></div>';
  }
  // Their group (Who is BOLD) and their open request for another (groupRequest in functions/index.js),
  // made on group-request.html, where they accept what the group asks of them; PIs and admins decide.
  var groupReq = null, gBusy = false, gError = '', unsubReq = null;
  function when(t){ return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); }
  function groupHtml(){
    var g = BoldJoin.groupOf(rec);
    var html = BoldJoin.groupBadge(g) + ' <a class="acct-handle" href="boldiquette.html#who-is-bold">What’s this?</a>';
    if (groupReq) return html + '<span class="st-links">You asked for ' + BoldJoin.groupBadge(groupReq.to) + ' on ' + when(groupReq.at) + ': the PIs and admins will decide. ' +
      '<button type="button" class="btn-text md-g-withdraw"' + (gBusy ? ' disabled' : '') + '>Withdraw</button></span>' +
      (gError ? '<p class="st-error">' + esc(gError) + '</p>' : '');
    return html + ' <a class="btn-text" href="group-request.html">Ask for another group</a>';
  }
  function callGroup(data){ return firebase.app().functions('europe-west2').httpsCallable('groupRequest')(data); }

  // A Slack field (by its label) and the record's field that says the same.
  var SLACK_SAME = [[/institution|affiliation|university|organi[sz]ation/i, 'institution'], [/role|position|title/i, 'role'],
    [/supervisor|advisor|adviser|contact/i, 'contact'], [/interest/i, 'interests'], [/start/i, 'startDate'], [/end/i, 'endDate'],
    [/based|location|city/i, 'basedIn'], [/website|link|scholar/i, 'links'], [/pronoun/i, 'pronouns']];
  function sameAs(label){ var m = SLACK_SAME.filter(function(x){ return x[0].test(label); })[0]; return m ? m[1] : ''; }
  // A new record's form, filled from Slack where it can be.
  function fromSlack(){
    var out = {};
    (BOLD.slackFields || []).forEach(function(f){
      var k = sameAs(f.label);
      if (k && ['institution', 'contact', 'interests', 'basedIn', 'links', 'pronouns'].indexOf(k) !== -1 && !out[k]) out[k] = f.value;
    });
    return out;
  }

  // Who can be the point of contact: those who can invite (as on the join form), from
  // joinInviters, since not every group can read the roster.
  var people = null;
  function loadPeople(){
    if (people) return;
    firebase.app().functions('europe-west2').httpsCallable('joinInviters')({ all: true }).then(function(r){
      people = ((r.data && r.data.people) || []).map(function(p){ return { name: p.name, email: String(p.email || '').toLowerCase() }; });
      render();
    }).catch(function(err){ console.error('[BOLD Profile] loading the people failed', err); people = []; render(); });
  }

  function render(){
    if (!me || rec === undefined || !opt) return;
    if ((editing === 'all' || editing === 'contact') && !people) { box.innerHTML = '<p class="proj-msg">Loading&hellip;</p>'; return; }
    if (editing === 'all') {
      box.innerHTML = '<div class="event-form join-form">' + BoldJoin.fieldsHtml(rec || fromSlack(), opt, { people: people }) +
        '<p class="ev-error" hidden></p><div class="event-form-actions"><button type="button" class="ev-save md-save">Save</button><button type="button" class="md-cancel">Cancel</button></div></div>';
      showContact();
      return;
    }
    var who = { name: me.name, email: me.email };
    var fund = fundingHtml(), fundingRow = fund ? '<dl class="facts" style="margin-top:0;border-top:none;">' + fund + '</dl>' : '';
    var editor = editing ? '<div class="event-form join-form md-editor">' + BoldJoin.rowHtml(editing, rec, opt, { people: people }) +
      '<p class="ev-error" hidden></p><div class="event-form-actions"><button type="button" class="ev-save md-save">Save</button><button type="button" class="md-cancel">Cancel</button></div></div>' : '';
    box.innerHTML = rec ? BoldJoin.factsHtml(rec, Object.assign({ group: groupHtml(), edit: true, editing: editing, editor: editor }, who)) + fundingRow :
      BoldJoin.factsHtml({}, who) + fundingRow + '<p class="proj-msg">Add your role, institution, research interests and dates, so the lab knows who you are.</p>' +
      '<div class="event-controls"><button type="button" class="btn-text md-edit">Add your details</button></div>';
    showContact();
    var first = editing && box.querySelector('.md-editor input, .md-editor select');
    if (first) first.focus({ preventScroll: true });
  }
  function showContact(){ var pick = box.querySelector('.jn-contact-pick'); shownContact = pick ? pick.value : ''; }

  // Enter in a row's box saves it.
  box.addEventListener('keydown', function(e){
    if (e.key !== 'Enter' || !e.target.matches('.md-editor input:not([type=checkbox]):not([type=radio])')) return;
    e.preventDefault(); box.querySelector('.md-save').click();
  });
  box.addEventListener('click', function(e){
    var t = e.target.closest('button');
    if (!t || t.disabled) return;
    if (t.classList.contains('md-edit')) { editing = t.getAttribute('data-edit') || 'all'; if (editing === 'all' || editing === 'contact') loadPeople(); render(); return; }
    if (t.classList.contains('md-g-withdraw')) {
      gBusy = true; gError = ''; render();
      callGroup({ action: 'withdraw', id: groupReq.id })
        .catch(function(err){ console.error('[BOLD Profile] withdrawing the group request failed', err); gError = (err && err.message) || 'Couldn’t withdraw it — try again.'; })
        .then(function(){ gBusy = false; render(); });
      return;
    }
    if (t.classList.contains('md-cancel')) { editing = false; render(); return; }
    if (!t.classList.contains('md-save')) return;
    var err = box.querySelector('.ev-error'), one = editing !== 'all' && BoldJoin.readRow(editing, box, rec);
    var d = one ? one.d : BoldJoin.read(box), p = one ? one.problem : BoldJoin.problem(d);
    if (p) { err.textContent = p; err.hidden = false; return; }
    // Their point of contact is who invited them: that goes through setMyInviter (they can't
    // write it, and it asks them to confirm). A typed one from before leaves it as it is.
    // Only when they change it: saving other details never asks anyone.
    var was = String((rec && rec.invitedBy && rec.invitedBy.email) || '');
    var inviter = d.inviterEmail !== undefined && d.inviterEmail !== shownContact ? d.inviterEmail : undefined;
    delete d.inviterEmail;
    (inviter && inviter !== was ? BOLD.confirmAction({ title: 'Save your details?', go: 'Save', effects: ['Send your point of contact a Slack message asking them to confirm they invited you'] }) : Promise.resolve(true))
      .then(function(ok){ if (ok) saveDetails(t, d, inviter, was, err); });
  });
  function saveDetails(t, d, inviter, was, err){
    t.disabled = true;
    db.collection('members').doc(me.email).set(Object.assign(d, { name: (rec && rec.name) || me.name || me.email, email: me.email, updatedAt: Date.now() }), { merge: true })
      .then(function(){
        if (inviter === undefined || inviter === was) return;
        return firebase.app().functions('europe-west2').httpsCallable('setMyInviter')({ email: inviter });
      })
      .then(function(){ editing = false; render(); })
      .catch(function(e2){
        console.error('[BOLD Profile] saving your details failed', e2);
        err.textContent = 'Couldn’t save — try again.'; err.hidden = false; t.disabled = false;
      });
  }

  BoldJoin.options(db, function(o){ opt = o; render(); });
  BOLD.onUser(function(user){
    if (unsub) { unsub(); unsub = null; }
    me = user && user.email ? { email: user.email.toLowerCase(), name: user.displayName || '' } : null;
    rec = undefined; editing = false; groupReq = null;
    if (unsubReq) { unsubReq(); unsubReq = null; }
    if (!me) return;
    unsubReq = db.collection('groupRequests').where('email', '==', me.email).where('status', '==', 'open').onSnapshot(function(s){
      groupReq = s.empty ? null : Object.assign({ id: s.docs[0].id }, s.docs[0].data()); if (!editing) render();
    }, function(e){ console.error('[BOLD Profile] loading your group request failed', e); });
    unsub = db.collection('members').doc(me.email).onSnapshot(function(s){
      rec = s.exists ? s.data() : null;
      // Not over what's being typed: saving draws it.
      if (!editing) render();
    }, function(e){ console.error('[BOLD Profile] loading your details failed', e); rec = null; render(); });
  });
})();
