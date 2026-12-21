(function(){
  'use strict';
  if (!BOLD.getAuth()) return;
  var db = firebase.firestore(BOLD.getApp());
  // Which rota this page is (functions/rota-kinds.js; pages/events/rotas.njk puts its row on #rota): its page, what
  // one of its meetings is called and how to speak of them. The group meetings' is the first: its calls name no rota.
  var rotaData = (document.getElementById('rota') || {}).dataset || {};
  var FIRST_PAGE = 'group-meetings.html', PAGE = rotaData.rota || FIRST_PAGE, IS_FIRST = PAGE === FIRST_PAGE || rotaData.first === 'true';
  var ONE = rotaData.one || 'group meeting', THE = rotaData.the || 'the group meetings', ABOUT = rotaData.about || 'group meetings';
  // A paper rota (the reading group): a slot is a paper, with its link, abstract and why it was chosen.
  var PAPER = rotaData.paper === 'true';
  // A rota with its own presenter pool (the reading group's): its organisers draw a rota from it, put anyone in the
  // roster on a slot, move them and record meetings already held. One whose open slots are asked for, not claimed
  // (the reading group's too). With either, its organisers settle who presents (rota-kinds.js).
  var POOL = rotaData.pool === 'true', ASK = rotaData.ask === 'true', ARRANGED = POOL || ASK;
  var forRota = function(data){ return IS_FIRST ? data || {} : Object.assign({ rota: PAGE }, data); };
  var call = function(name, data){ return firebase.app().functions('europe-west2').httpsCallable('groupRota' + name)(forRota(data)); };
  var seriesCall = function(action, id){ return firebase.app().functions('europe-west2').httpsCallable('eventSeries')({ action: action, id: id }); };
  var moveCall = function(date){ return firebase.app().functions('europe-west2').httpsCallable('moveMeeting')({ kind: 'series', id: access.seriesId, scope: 'once', date: date, to: { cancelled: true } }); };
  var esc = BOLD.escapeHtml, msg = document.getElementById('rotaMessage'), body = document.getElementById('rotaBody');
  var user = null, access = null, meetings = [], slots = [], members = [], people = [], seasons = [], projects = [], busy = false;
  var seriesDescription = '', seriesInfoFailed = false;
  var changes = [], changesLoaded = false, changesLoading = false, changesFailed = false, changesLast = null, changesMore = false;
  var params = new URLSearchParams(location.search), edition = params.get('edition') || '', selectedDate = params.get('date') || (/\d{4}-\d{2}-\d{2}$/.test(edition) ? edition.slice(-10) : ''), selectedSlot = params.get('slot') || '';
  var tabs = ['upcoming', 'archive', 'info', 'organisers'];
  var tab = params.get('tab') || (params.get('archive') === '1' ? 'archive' : 'upcoming');
  if (tab === 'history' || tab === 'tracker') tab = 'organisers';
  if (!tabs.includes(tab)) tab = 'upcoming';
  var archive = tab === 'archive';
  var search = '', panel = null, visibleCount = 10, pendingJump = !!selectedDate;
  // ?tab=organisers&show=declined: the Declined list (a decline's message to the organisers leads there).
  var showDeclined = params.get('show') === 'declined';
  var resourceHint = document.createElement('div');
  resourceHint.className = 'rota-resource-hint';
  resourceHint.setAttribute('role', 'tooltip');
  resourceHint.hidden = true;
  document.body.appendChild(resourceHint);
  function hideResourceHint(){ resourceHint.hidden = true; }
  function showResourceHint(target){
    resourceHint.textContent = target.dataset.rotaHint;
    resourceHint.hidden = false;
    var rect = target.getBoundingClientRect(), gap = 5, edge = 8;
    resourceHint.style.left = Math.max(edge, Math.min(rect.left, window.innerWidth - resourceHint.offsetWidth - edge)) + 'px';
    resourceHint.style.top = rect.bottom + gap + 'px';
  }
  function updateTabs(){
    document.querySelectorAll('.rota-tab').forEach(function(button){
      if (button.dataset.tab === 'organisers') button.hidden = !(access && access.admin);
      var active = button.dataset.tab === tab;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    });
    body.setAttribute('aria-labelledby', 'rotaTab-' + tab);
  }
  updateTabs();
  function setTab(next, focus){
    if (!tabs.includes(next) || next === tab || next === 'organisers' && !(access && access.admin)) return;
    BOLD.switchTab('.rota-tabs', document.getElementById('rota'), function(){
      tab = next; archive = next === 'archive'; panel = null; pendingJump = false; selectedDate = ''; selectedSlot = ''; visibleCount = 10;
      var url = new URL(location.href);
      ['archive', 'date', 'slot', 'edition', 'tab'].forEach(function(key){ url.searchParams.delete(key); });
      if (next !== 'upcoming') url.searchParams.set('tab', next);
      history.replaceState(null, '', url.pathname + url.search);
      updateTabs(); render();
    });
    if (next === 'organisers' && (!changesLoaded || changesFailed)) loadChangelog(false);
    if (focus) document.querySelector('.rota-tab.active').focus();
  }
  function text(s){ msg.textContent = s; msg.hidden = !s; }
  function name(id, legacy){
    var p = people.filter(function(x){ return x.slackId === id; })[0];
    return p ? p.name || legacy || 'Presenter' : legacy || (id ? 'Unresolved presenter' : 'Unassigned');
  }
  function initials(person){
    var parts = String(person || '').trim().split(/\s+/);
    return ((parts[0] || '').charAt(0) + (parts.length > 1 ? parts[parts.length - 1].charAt(0) : '')).toUpperCase();
  }
  function fmt(date){ return new Date(date + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); }
  function projectHref(p){ return 'project.html#id=' + encodeURIComponent(p.cardId || p.id) + (p.boardId ? '&board=' + encodeURIComponent(p.boardId) : '') + '&tab=presentations'; }
  // `date` is the meeting's own date (its slots' meetingId); `onDate` where it was moved to on the Calendar.
  function past(m){ return !!m && ((m.onDate || m.date) + 'T' + (m.startTime || '00:00')) <= new Date().toLocaleString('sv-SE', { timeZone: 'Europe/London', hour12: false }).replace(' ', 'T').slice(0, 16); }
  function future(m){ return !!m && !m.hidden && m.status !== 'skipped' && !past(m); }
  function mine(s){ return !!access && !!access.slackId && !!s.presenterSlackId && s.presenterSlackId === access.slackId; }
  function able(s){ return !!access && mine(s) && future(meetings.filter(function(m){ return m.date === s.meetingId; })[0]) && !s.pendingActionId; }
  // Their slots to swap from: upcoming, with nothing pending, and not in a draft (isDraft).
  function ownSlots(){ return slots.filter(function(s){ var m = meetings.filter(function(x){ return x.date === s.meetingId; })[0]; return mine(s) && !s.pendingActionId && future(m) && !isDraft(m); }); }
  function disabled(ok, reason){ return ok ? '' : ' disabled title="' + esc(reason) + '"'; }
  function slotLabel(s){ return 'Slot ' + s.slotNumber; }
  function isDiscussion(s){ return s.slotType === 'discussion'; }
  function actionsHtml(id, label, controls){
    return '<div class="rota-actions"><button type="button" class="rota-actions-trigger" aria-label="' + esc(label) + '" aria-expanded="false" aria-controls="' + esc(id) + '" title="' + esc(label) + '">&#8943;</button><div class="rota-actions-menu" id="' + esc(id) + '">' + controls + '</div></div>';
  }
  function swapHtml(s, ready, reason){
    var hint = ready ? 'Request Swap' : 'Request Swap · ' + reason;
    return '<span class="rota-swap-hint" data-rota-hint="' + esc(hint) + '"' + (ready ? '' : ' tabindex="0" aria-label="' + esc(hint) + '"') + '><button type="button" class="rota-swap-trigger" data-action="swap" data-id="' + esc(s.id) + '" aria-label="Request swap"' + (ready ? '' : ' disabled') + '><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4"/></svg></button></span>';
  }
  function declineHtml(s, ready, reason){
    var hint = ready ? 'Decline slot' : 'Decline slot · ' + reason;
    return '<span class="rota-swap-hint" data-rota-hint="' + esc(hint) + '"' + (ready ? '' : ' tabindex="0" aria-label="' + esc(hint) + '"') + '><button type="button" class="rota-swap-trigger" data-action="recuse" data-id="' + esc(s.id) + '" aria-label="Decline slot"' + (ready ? '' : ' disabled') + '><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"/></svg></button></span>';
  }
  function discussionHtml(s){
    var m = meetings.filter(function(x){ return x.date === s.meetingId; })[0];
    var admin = access && access.admin;
    var controls = admin ? '<button type="button" class="btn-text" data-action="configureSlot" data-id="' + esc(s.id) + '"' + disabled(future(m), 'Only upcoming discussions can be changed') + '>Edit discussion</button>' +
      '<button type="button" class="btn-text" data-action="deleteSlot" data-id="' + esc(s.id) + '"' + disabled(future(m) && s.origin === 'site', 'Only a new, upcoming discussion can be removed') + '>Remove slot</button>' : '';
    return '<article class="rota-slot" id="slot-' + esc(s.meetingId) + '-' + esc(s.slotNumber) + '"><div class="rota-slot-head"><h3>' + esc(slotLabel(s)) + '</h3></div>' +
      '<div class="rota-slot-content"><span class="rota-avatar rota-avatar--bold" aria-hidden="true"><img src="assets/img/bold-discussion.png" alt=""></span><div class="rota-slot-details">' +
      '<div class="rota-person-row"><p class="rota-person">BOLD</p>' + (controls ? actionsHtml('rota-actions-' + s.id, 'Actions for ' + slotLabel(s), controls) : '') + '</div>' +
      '<p class="rota-topic">' + esc(s.topic || 'Group discussion') + '</p></div></div></article>';
  }
  // A slot's open offer, as the server gives it: to whoever it's for (`mine`), and to the rota's organisers.
  function offerOn(s){ return (access && access.offers || []).filter(function(o){ return o.slotId === s.id; })[0]; }
  function answerHtml(o){
    return '<button type="button" class="btn-text" data-action="answerOffer" data-decision="accept" data-id="' + esc(o.id) + '">Accept</button> · <button type="button" class="btn-text" data-action="answerOffer" data-decision="decline" data-id="' + esc(o.id) + '">Decline</button>';
  }
  // How an offer's message went, for its organisers: it's answered on the rota whatever Slack did.
  var OFFER_SENT = { sent: 'sent on Slack too', pilot: 'in pilot, so the Slack message went to its testers only', site: 'on BOLD.OS only, as they have these Slack messages off',
    failed: 'the Slack message failed, so it’s on BOLD.OS only', uncertain: 'the Slack message may not have arrived', queued: 'sending' };
  function slotHtml(s){
    if (isDiscussion(s)) return discussionHtml(s);
    var assigned = !!s.presenterSlackId || !!s.legacyMemberId || !!s.legacyName;
    var project = s.projectId ? projects.filter(function(p){ return p.id === s.projectId; })[0] : null;
    var m = meetings.filter(function(x){ return x.date === s.meetingId; })[0];
    var own = mine(s), admin = access && access.admin, offer = offerOn(s);
    var can = able(s), adminEdit = admin && assigned && !s.pendingActionId, open = !assigned && future(m) && !s.pendingActionId;
    var alreadyPresenting = access && slots.some(function(x){ return x.meetingId === s.meetingId && x.presenterSlackId === access.slackId; });
    var claimant = open && !alreadyPresenting && access && (POOL ? !!(access.pool && access.pool.member) : access.registered && access.eligible || access.preview);
    var why = !access ? 'Sign in to use this action' : access.reason || 'Only the assigned presenter may use this action for an upcoming slot';
    var swapSources = !own ? ownSlots() : [];
    var draft = !!m && isDraft(m);
    var swapReason = !s.presenterSlackId ? 'This slot has no presenter' : !future(m) ? 'Only upcoming slots can be swapped' : draft ? 'This rota is still a draft: swaps open once it is published' : s.pendingActionId ? 'A change is already pending' : !swapSources.length ? 'You need your own upcoming slot' : access && access.reason || 'An active eligible rota registration is required';
    var swapReady = !!s.presenterSlackId && future(m) && !draft && !s.pendingActionId && !!swapSources.length && !!access && (POOL || access.registered && access.eligible || access.preview);
    var editAllowed = can || admin && assigned && !s.pendingActionId;
    var editButton = function(field, label, missing){ return '<button type="button" class="rota-field-button' + (missing ? ' is-missing' : '') + '" data-action="edit" data-focus="' + field + '" data-id="' + esc(s.id) + '" aria-label="' + esc(missing ? label : 'Edit ' + ({ topic: 'title', projectId: 'project', paperUrl: 'paper link', abstract: 'abstract', why: 'reason' }[field] || 'slides')) + '"' + disabled(editAllowed, why) + '>' + esc(label) + '</button>'; };
    var slide = s.slidesUrl ? '<a data-rota-slides-link href="' + esc(s.slidesUrl) + '" target="_blank" rel="noopener">Slides <span class="rota-resource-arrow" aria-hidden="true">↗</span></a>' : own ? editButton('slidesUrl', 'Add slides', true) : '';
    var projectLink = s.projectId ? '<a href="' + (project ? projectHref(project) : 'project.html#id=' + encodeURIComponent(s.projectId) + '&tab=presentations') + '" title="' + esc(project && project.title || 'Project') + '">Project <span class="rota-resource-arrow" aria-hidden="true">↗</span></a>' : own ? editButton('projectId', 'Add project', true) : '';
    var topic = own ? editButton('topic', s.topic || 'Add title', !s.topic) : esc(s.topic || 'Topic to come');
    var paperHtml = '';
    if (PAPER) {
      // The paper in place of the project and slides: its link beside the title, then why and the abstract.
      topic = own ? editButton('topic', s.topic || 'Add paper title', !s.topic) : esc(s.topic || 'Paper to come');
      slide = s.paperUrl ? '<a data-rota-paper-link href="' + esc(s.paperUrl) + '" target="_blank" rel="noopener">Paper <span class="rota-resource-arrow" aria-hidden="true">↗</span></a>' : own ? editButton('paperUrl', 'Add link', true) : '';
      projectLink = '';
      paperHtml = (s.why ? '<p class="rota-why">' + (own ? editButton('why', s.why, false) : esc(s.why)) + '</p>' : own ? '<p class="rota-why">' + editButton('why', 'Add why you chose it', true) + '</p>' : '') +
        (s.abstract ? '<details class="rota-abstract"><summary>Abstract</summary><div class="md-desc">' + BoldMarkdown.render(s.abstract) + '</div></details>' : own ? '<p class="rota-why">' + editButton('abstract', 'Add abstract', true) + '</p>' : '');
    }
    var presenter = name(s.presenterSlackId, s.legacyName);
    var profileId = s.presenterSlackId || (s.legacyMemberId && (members.filter(function(x){ return x.legacyMemberId === s.legacyMemberId; })[0] || {}).id) || '';
    var hasProfile = !!profileId && people.some(function(p){ return p.slackId === profileId; });
    var presenterHtml = hasProfile ? '<a href="person.html?id=' + encodeURIComponent(profileId) + '">' + esc(presenter) + '</a>' : esc(presenter);
    var sharedPhoto = assigned && !!s.presenterSlackId && !!BOLD.photo;
    var outcome = assigned && !future(m) ? (s.outcome === 'presented' ? 'Presented' : s.outcome === 'did-not-present' ? 'Did not present' : 'Unconfirmed') : '';
    // An organiser sets, changes or clears a slot's presenter at once (groupRotaAssign), beside claims and offers;
    // where organisers set the presenters, they move them too.
    var assignControls = admin ? '<button type="button" class="btn-text" data-action="assign" data-id="' + esc(s.id) + '"' + disabled(!s.pendingActionId, 'A change is already pending') + '>' + (assigned ? 'Change presenter' : 'Set presenter') + '</button>' +
      (POOL && assigned ? '<button type="button" class="btn-text" data-action="move" data-id="' + esc(s.id) + '"' + disabled(!s.pendingActionId, 'A change is already pending') + '>Move presenter</button>' : '') : '';
    // A paper rota's organisers draft the session's announcement from its paper, to post themselves.
    var announceControl = PAPER && admin && assigned && future(m) ? '<button type="button" class="btn-text" data-action="announce" data-id="' + esc(s.id) + '"' + disabled(!!s.topic, 'Its presenter hasn’t given the paper’s title yet') + '>Draft announcement</button>' : '';
    assignControls += announceControl;
    // Removed by an organiser: an untouched open slot, or any slot of a meeting to come with nothing pending.
    var untouched = s.origin === 'site' && s.revision === 0 && !assigned;
    var menuControls = assignControls + (!own && admin && assigned ? '<button type="button" class="btn-text" data-action="edit" data-id="' + esc(s.id) + '"' + disabled(adminEdit, why) + '>' + (PAPER ? 'Edit paper' : s.slidesUrl ? 'Edit talk' : 'Add slides URL / edit talk') + '</button>' : '') +
      (!assigned && future(m) && admin ? '<button type="button" class="btn-text" data-action="offer" data-id="' + esc(s.id) + '"' + disabled(!s.pendingActionId && !draft, draft ? 'This rota is still a draft: set its presenters yourself, or publish it first' : 'An offer is already pending') + '>Offer slot</button>' : '') +
      (!assigned && s.pendingActionId && admin ? '<button type="button" class="btn-text" data-action="cancelOffer" data-pending="' + esc(s.pendingActionId) + '">Withdraw offer</button>' : '') +
      (!own && !future(m) && admin ? '<button type="button" class="btn-text" data-action="outcome" data-id="' + esc(s.id) + '">Set outcome</button>' : '') +
      (admin && (untouched || future(m)) ? '<button type="button" class="btn-text" data-action="deleteSlot" data-id="' + esc(s.id) + '"' + disabled(!s.pendingActionId, 'A swap or an offer is pending') + '>Remove slot</button>' : '') +
      (!assigned && admin ? '<button type="button" class="btn-text" data-action="configureSlot" data-id="' + esc(s.id) + '"' + disabled(future(m) && !s.pendingActionId && !s.topic && !s.projectId && !s.slidesUrl && !s.paperUrl && !s.abstract && !s.why, 'Only an empty upcoming slot can become a BOLD discussion') + '>Set as BOLD discussion</button>' : '');
    var slotActions = (own ? declineHtml(s, can, why) + (POOL && assignControls ? actionsHtml('rota-actions-' + s.id, 'Actions for ' + slotLabel(s), assignControls) : '') : menuControls ? actionsHtml('rota-actions-' + s.id, 'Actions for ' + slotLabel(s), menuControls) : '') + (!own && s.presenterSlackId ? swapHtml(s, swapReady, swapReason) : '');
    // Where organisers set the presenters and a session has one slot, "Slot 1" says nothing: left out.
    var alone = POOL && slots.filter(function(x){ return x.meetingId === s.meetingId; }).length === 1;
    return '<article class="rota-slot" id="slot-' + esc(s.meetingId) + '-' + esc(s.slotNumber) + '"><div class="rota-slot-head">' + (alone ? '' : '<h3>' + esc(slotLabel(s)) + '</h3>') + (outcome ? own && admin ? '<button type="button" class="rota-outcome rota-outcome-edit" data-action="outcome" data-id="' + esc(s.id) + '" title="Set outcome">' + esc(outcome) + '</button>' : '<span class="rota-outcome">' + esc(outcome) + '</span>' : '') + '</div>' +
      '<div class="rota-slot-content"><span class="rota-avatar' + (assigned ? ' member-photo' : ' rota-avatar--open') + '"' + (sharedPhoto ? ' data-id="' + esc(s.presenterSlackId) + '" data-name="' + esc(presenter) + '"' : '') + ' aria-hidden="true">' + (assigned ? esc(initials(presenter)) : '+') + '</span><div class="rota-slot-details">' +
      '<div class="rota-person-row"><p class="rota-person">' + presenterHtml + (assigned && !hasProfile && (s.presenterSlackId || s.legacyMemberId) ? ' <span class="rota-muted">(unresolved account)</span>' : '') + '</p>' + slotActions + '</div>' +
      (assigned ? (topic ? '<p class="rota-topic">' + topic + '</p>' : '') + (slide || projectLink ? '<p class="rota-resources">' + slide + projectLink + '</p>' : '') + paperHtml :
        offer && offer.mine ? '<p class="rota-offer">Offered to you. ' + answerHtml(offer) + '</p>' :
        (offer && admin ? '<p class="rota-offer rota-muted">Offered to ' + esc(name(offer.recipientSlackId)) + ', awaiting their answer: ' + esc(OFFER_SENT[offer.notificationState] || OFFER_SENT.queued) + '.</p>' : '') +
        (ASK ? askHtml(s, open, alreadyPresenting) : '<button type="button" class="btn-text rota-claim" data-action="claim" data-id="' + esc(s.id) + '"' + disabled(claimant, alreadyPresenting ? 'You already present at this meeting' : POOL && open ? 'Only presenters in the pool can claim a slot: put yourself forward on the Info tab' : access && access.reason || 'This slot is unavailable') + '>Claim slot</button>')) + '</div></div></article>';
  }
  // An open slot where organisers set the presenters: asked for, not claimed. Whoever sees it asks (or has, and
  // can withdraw); its organisers see who asks, and approve or decline.
  function askHtml(s, open, alreadyPresenting){
    if (!open || !access) return '';
    var pool = access.pool || {};
    if (access.admin) return (pool.asks || []).filter(function(x){ return x.slotId === s.id; }).map(function(x){
      return '<p class="rota-ask"><span>' + esc(name(x.slackId)) + ' asks to present</span>' + askButtons(x) + '</p>'; }).join('');
    if ((pool.asked || []).indexOf(s.id) >= 0) return '<p class="rota-ask"><span>You’ve asked to present. The organisers will answer.</span> <button type="button" class="btn-text" data-action="askWithdraw" data-id="' + esc(s.id) + '">Withdraw</button></p>';
    return '<button type="button" class="btn-text rota-claim" data-action="ask" data-id="' + esc(s.id) + '"' + disabled(access.slackId && !alreadyPresenting, alreadyPresenting ? 'You already present at this meeting' : 'Your Slack account is not uniquely matched in the roster') + '>Ask to present</button>';
  }
  function askButtons(x){
    var button = function(what, label){ return ' <button type="button" class="btn-text" data-action="askDecide" data-do="' + what + '" data-id="' + esc(x.slotId) + '" data-slack="' + esc(x.slackId) + '">' + label + '</button>'; };
    return button('approve', 'Approve') + button('decline', 'Decline');
  }
  // Whom a meeting's organisers have still to tell of changes they made without telling (the server's `untold`,
  // by slot number): whoever is still on the slot they were put on, and whoever was taken off one. Never themselves.
  function untoldOf(m){
    var out = [], me = access && access.slackId;
    Object.keys(m.untold || {}).forEach(function(n){
      var u = m.untold[n], row = slots.filter(function(s){ return s.meetingId === m.date && String(s.slotNumber) === String(n); })[0];
      if (u.on && u.on !== me && u.on !== u.off && row && row.presenterSlackId === u.on) out.push('Tell ' + name(u.on) + ' they present on ' + fmt(m.onDate || m.date));
      if (u.off && u.off !== me && u.on !== u.off) out.push('Tell ' + name(u.off) + ' they no longer present that day');
    });
    return out;
  }
  function meetingHtml(m, index){
    var rows = slots.filter(function(s){ return s.meetingId === m.date; }).sort(function(a,b){ return a.slotNumber - b.slotNumber; });
    var removable = m.origin === 'site' && rows.every(function(s){ return s.origin === 'site' && s.revision === 0 && !s.presenterSlackId && !s.legacyMemberId && !s.legacyName && !s.topic && !s.projectId && !s.slidesUrl && !s.paperUrl && !s.abstract && !s.why && !s.pendingActionId && s.outcome === 'unconfirmed'; });
    var untold = access && access.admin && !past(m) ? untoldOf(m) : [];
    var controls = access && access.admin ? (untold.length ? '<button type="button" class="btn-text" data-action="tellPending" data-date="' + esc(m.date) + '">Tell ' + untold.length + (untold.length === 1 ? ' person' : ' people') + ' of the changes</button>' : '') +
      '<button type="button" class="btn-text" data-action="meeting" data-date="' + esc(m.date) + '">Edit meeting</button>' +
      '<button type="button" class="btn-text" data-action="skipMeeting" data-date="' + esc(m.date) + '"' + disabled(!past(m) && m.status !== 'skipped', m.status === 'skipped' ? 'This meeting is already skipped' : 'Only upcoming meetings can be skipped') + '>Skip meeting</button>' +
      (POOL ? '<button type="button" class="btn-text" data-action="shift" data-date="' + esc(m.date) + '"' + disabled(!past(m) && rows.some(function(s){ return s.presenterSlackId || s.legacyName; }), past(m) ? 'Only meetings to come can be pushed back' : 'Nobody presents at this meeting') + '>Push presenters back a week</button>' : '') +
      '<button type="button" class="btn-text" data-action="deleteMeeting" data-date="' + esc(m.date) + '"' + disabled(removable, 'Only a new meeting with untouched open slots can be removed') + '>Remove meeting</button>' : '';
    return '<section class="rota-meeting' + (index === 0 && !archive ? ' is-next' : '') + '" id="date-' + esc(m.date) + '"><div class="rota-meeting-head has-actions"><div>' + (index === 0 && !archive ? '<span class="rota-meeting-eyebrow">Next meeting</span>' : '') + (POOL && isDraft(m) ? '<span class="rota-meeting-eyebrow rota-draft-mark">Draft · organisers only</span>' : '') + '<h2>' + esc(fmt(m.onDate || m.date)) + '</h2></div><p>' + esc(m.startTime || '') + (m.onDate && m.onDate !== m.date ? ' · Moved from ' + esc(fmt(m.date)) : '') + (m.status === 'skipped' ? ' · Skipped' + (m.skipReason ? ': ' + esc(m.skipReason) : '') : '') + '</p>' +
      (controls ? actionsHtml('rota-actions-meeting-' + m.date, 'Actions for meeting on ' + fmt(m.date), controls) : '') + '</div>' +
      (m.status === 'skipped' ? '' : '<div class="rota-slots rota-slots--' + Math.min(rows.length, 3) + '">' + rows.map(slotHtml).join('') + '</div>') + '</section>';
  }
  // A meeting of a draft rota (a season not yet published): only its organisers see it.
  function isDraft(m){ return seasons.some(function(s){ return s.id === m.seasonId && s.publicationState === 'draft'; }); }
  function changesHtml(){
    if (changesFailed) return '<p>Could not load the history. Reload the page to try again.</p>';
    if (changesLoading && !changesLoaded) return '<p>Loading changes…</p>';
    if (!changesLoaded) return '';
    var own = changes;
    if (!own.length && !changesMore) return '<p>No changes recorded yet.</p>';
    return '<ol class="rota-changelog-list">' + own.map(function(e){
      var label = e.date && e.slotNumber ? fmt(e.date) + ' · Slot ' + e.slotNumber : e.title || e.docId || 'Slot';
      var href = e.kind !== 'deleted' && e.date && e.slotNumber ? PAGE + '?date=' + encodeURIComponent(e.date) + '&slot=' + encodeURIComponent(e.slotNumber) : '';
      var by = e.by && (e.by.name || e.by.email);
      return '<li><time>' + esc(new Date(e.at).toLocaleString()) + '</time> · ' + (href ? '<a href="' + esc(href) + '">' + esc(label) + '</a>' : esc(label)) + ' · ' + esc(e.note || e.kind || 'Changed') + (by ? ' · ' + esc(by) : '') + '</li>';
    }).join('') + '</ol>' + (changesMore ? '<button type="button" class="btn-text" data-action="moreChangelog"' + (changesLoading ? ' disabled' : '') + '>Show more</button>' : '');
  }
  function changelogHtml(){
    return '<section class="rota-changelog" id="rotaChangelog"><h2>History</h2><div id="rotaChangelogContent">' + changesHtml() + '</div></section>';
  }
  function infoHtml(){
    var edit = '<button type="button" class="btn-text" data-action="editSeries"' + disabled(access && access.admin && access.seriesId, 'Only a series organiser, PI or admin can edit this information') + '>Edit info</button>';
    var content = seriesInfoFailed ? '<p>Could not load the meeting information. Reload the page to try again.</p>'
      : seriesDescription ? '<div class="md-desc">' + BoldMarkdown.render(seriesDescription) + '</div>'
        : '<p class="rota-info-empty">Information about ' + esc(THE) + ' has not been added yet.</p>';
    return '<section class="rota-info"><div class="rota-info-head"><h2>About ' + esc(ABOUT) + '</h2>' + edit + '</div>' + content + '</section>' + participationHtml();
  }
  function participationHtml(){
    if (POOL) {
      // The organisers draw the rota from a pool: say whether they're in it, and let anyone else put themselves forward.
      var pool = access && access.pool || {}, known = access && access.slackId;
      var inPool = (pool.members || []).slice().sort(function(x, y){ return name(x).localeCompare(name(y)); });
      // What BOLD.OS sends a presenter on its own, said where they join.
      var reminders = PAPER ? '<p class="event-form-hint">When a rota is published you’re told your date. A week before your turn, on the Monday morning, BOLD.OS asks you for your paper by that Friday, and reminds you at noon on the Wednesday and the Friday while it’s still missing. Turn these off in your profile’s Settings.</p>' : '';
      return '<section class="rota-participation"><h2>Your participation</h2>' + reminders + '<p>' + (pool.member ? 'You are in the presenter pool: the organisers may put you on the rota.' : pool.nominated ? 'You have put yourself forward to present: pending until the organisers add you to the pool.' : 'The organisers choose who presents. Ask for an open date on the Upcoming tab, or put yourself forward if you’d like to.') + '</p><div class="rota-manage-controls">' +
        (pool.member ? '<button type="button" class="btn-text" data-action="pool" data-do="leave">Leave the presenter pool</button>'
          : pool.nominated ? '<button type="button" class="btn-text" data-action="pool" data-do="withdraw">Withdraw</button>'
            : '<button type="button" class="btn-text" data-action="pool" data-do="nominate"' + disabled(known, 'Your Slack account is not uniquely matched in the roster') + '>Nominate yourself to present</button>') + '</div>' +
        // Who is in the pool, for everyone who sees the rota; their own nomination, pending, and nobody else's.
        '<h3 class="rota-pool-title">In the presenter pool (' + inPool.length + ')</h3>' + (inPool.length || pool.nominated ? '<ul class="rota-pool-list">' + inPool.map(function(id){ return '<li><span>' + esc(name(id)) + '</span></li>'; }).join('') +
          (pool.nominated ? '<li><span>' + esc(name(known)) + '</span> <em class="rota-muted">pending</em></li>' : '') + '</ul>' : '<p>Nobody yet.</p>') + '</section>';
    }
    return '<section class="rota-participation"><h2>Your participation</h2><div class="rota-manage-controls">' +
      '<button type="button" class="btn-text" data-action="register"' + disabled(access && access.eligible && !access.registered, access && access.registered ? 'You are already in the presenter pool' : 'Only BOLD-internal members and above can present') + '>Resume rota participation</button>' +
      '<button type="button" class="btn-text" data-action="leave"' + disabled(access && access.registered, 'Join the rota before leaving future registration') + '>Leave future registration</button></div></section>';
  }
  function organisersHtml(){
    return '<section class="rota-manage"><h2>Rota management</h2><div class="rota-manage-controls">' +
      '<button type="button" class="btn-text" data-action="editSeries"' + disabled(access && access.admin && access.seriesId, 'Only a series organiser, PI or admin can edit the series') + '>Edit event series</button>' +
      '<button type="button" class="btn-text" data-action="seriesVisibility"' + disabled(access && access.admin && access.seriesId, 'Only a series organiser, PI or admin can change visibility') + '>' + (access && access.seriesHidden === false ? 'Hide event series' : 'Release event series') + '</button>' +
      '<button type="button" class="btn-text" data-action="season"' + disabled(access && access.admin, 'Only a rota administrator can edit a season') + '>Edit season</button>' +
      '<button type="button" class="btn-text" data-action="meeting"' + disabled(access && access.admin, 'Only a rota administrator can add a meeting') + '>Add meeting</button></div></section>' + (POOL ? poolHtml() + draftsHtml() : '') + (ARRANGED ? declinesHtml() : '') + changelogHtml();
  }
  // The presenter pool, for the organisers of a rota that has one: who is in it, who put themselves forward.
  function poolHtml(){
    var pool = access && access.pool || {}, members = pool.members || [], nominations = pool.nominations || [], asks = pool.asks || [];
    var byName = function(x, y){ return name(x).localeCompare(name(y)); };
    var row = function(id, controls){ return '<li><span>' + esc(name(id)) + '</span>' + controls + '</li>'; };
    var button = function(what, id, label){ return ' <button type="button" class="btn-text" data-action="pool" data-do="' + what + '" data-slack="' + esc(id) + '">' + label + '</button>'; };
    return '<section class="rota-pool"><h2>Presenter pool</h2><p>Whom the rota is drawn from. Being in it puts nobody on a slot.</p><div class="rota-manage-controls">' +
      '<button type="button" class="btn-text" data-action="poolAdd">Add someone</button><button type="button" class="btn-text" data-action="poolAddRole"' + disabled((pool.roles || []).length, 'No BOLD-internal member has a role yet') + '>Add everyone with a role</button></div>' +
      (asks.length ? '<h3>Asked to present (' + asks.length + ')</h3><ul class="rota-pool-list">' + asks.map(function(x){
        var slot = slots.filter(function(v){ return v.id === x.slotId; })[0];
        return '<li><span>' + esc(name(x.slackId)) + ' · ' + esc(slot ? fmt(slot.meetingId) : '') + '</span>' + askButtons(x) + '</li>'; }).join('') + '</ul>' : '') +
      (nominations.length ? '<h3>Put themselves forward (' + nominations.length + ')</h3><ul class="rota-pool-list">' + nominations.map(function(id){ return row(id, button('accept', id, 'Add to pool') + button('dismiss', id, 'Dismiss')); }).join('') + '</ul>' : '') +
      '<h3>In the pool (' + members.length + ')</h3>' + (members.length ? '<ul class="rota-pool-list">' + members.slice().sort(byName).map(function(id){ return row(id, button('remove', id, 'Remove')); }).join('') + '</ul>' : '<p>Nobody yet.</p>') + '</section>';
  }
  // A published rota whose presenters haven't all been told (the season's `told`): what its button says.
  var UNTOLD = { skipped: 'Tell them', failed: 'Try again', sending: 'Try again' };
  // Drawing a rota from the pool: the drafts, each to rearrange on the rota itself, draw again, publish or discard.
  function draftsHtml(){
    var inPool = (access && access.pool && access.pool.members || []).length;
    var drafts = seasons.filter(function(s){ return s.publicationState === 'draft'; });
    var button = function(what, id, label){ return ' <button type="button" class="btn-text" data-action="' + what + '" data-season="' + esc(id) + '">' + label + '</button>'; };
    return '<section class="rota-pool rota-drafts"><h2>Draw a rota</h2><p>One presenter a week from the pool: whoever hasn’t presented first, in random order with institutions mixed, then whoever presented longest ago. It stays a draft, seen by organisers only, until you publish it.</p><div class="rota-manage-controls">' +
      '<button type="button" class="btn-text" data-action="draftNew"' + disabled(inPool, 'Nobody is in the presenter pool yet') + '>Draw a rota from the pool</button></div>' +
      (drafts.length ? '<h3>Drafts</h3><ul class="rota-pool-list">' + drafts.map(function(s){
        var own = meetings.filter(function(m){ return m.seasonId === s.id; }).map(function(m){ return m.date; }).sort();
        return '<li><span>' + esc(s.label || s.id) + ' · ' + own.length + ' meeting' + (own.length === 1 ? '' : 's') + (own.length ? ' from ' + esc(fmt(own[0])) : '') + '</span>' +
          button('draftAgain', s.id, 'Draw again') + button('draftPublish', s.id, 'Publish') + button('draftDiscard', s.id, 'Discard') + '</li>';
      }).join('') + '</ul><p class="event-form-hint">Rearrange a draft on the Upcoming tab: Move presenter and Change presenter work on it.</p>' : '') +
      // Published without telling its presenters, or with some who couldn't be told: offered here until it's done.
      seasons.filter(function(s){ return s.publicationState === 'published' && UNTOLD[s.told]; }).map(function(s){
        var missed = s.toldFailed || [], label = '“' + esc(s.label || s.id) + '”';
        return '<p>' + (s.told === 'skipped' ? label + ' was published without telling its presenters.'
          : s.told === 'failed' && missed.length ? missed.length + (missed.length === 1 ? ' presenter' : ' presenters') + ' of ' + label + ' couldn’t be told: ' + missed.map(function(id){ return esc(name(id)); }).join(', ') + '.'
          : 'Telling the presenters of ' + label + ' didn’t finish.') + button('draftTell', s.id, UNTOLD[s.told]) + '</p>'; }).join('') + '</section>';
  }
  // Who declined a slot and why: the organisers', where they set the presenters.
  function declinesHtml(){
    var list = access && access.declines || [];
    if (!list.length) return '';
    // Each with its reason, read here only, and its date leading to the slot, to choose who presents.
    return '<section class="rota-pool rota-declines" id="rota-declined"><h2>Declined</h2><ul class="rota-pool-list">' + list.map(function(x){
      var on = x.date ? '<a href="' + esc(PAGE + '?date=' + encodeURIComponent(x.date) + (x.slotNumber ? '&slot=' + encodeURIComponent(x.slotNumber) : '')) + '">' + esc(fmt(x.date)) + '</a>' : '';
      return '<li><span><strong>' + esc(name(x.bySlackId)) + '</strong> · ' + on + (x.topic ? ' · ' + esc(x.topic) : '') + '<br>' + esc(x.reason) + '</span></li>';
    }).join('') + '</ul></section>';
  }
  function loadChangelog(more){
    if (changesLoading) return;
    changesLoading = true; changesFailed = false;
    var root = document.getElementById('rotaChangelogContent');
    if (root) root.innerHTML = changesHtml();
    // This rota's own, as far as the viewer sees its series (firestore.rules rotaChangelog).
    var query = db.collection('rotaChangelog').where('series', '==', access.seriesId).where('visibleTo', 'in', BOLD.visibleLevels()).orderBy('at', 'desc');
    if (more && changesLast) query = query.startAfter(changesLast);
    query.limit(51).get().then(function(q){
      var page = q.docs.slice(0, 50);
      changes = (more ? changes : []).concat(page.map(function(d){ return d.data(); }));
      changesLast = page.length ? page[page.length - 1] : changesLast;
      changesMore = q.docs.length > 50;
      changesLoaded = true; changesLoading = false;
      var content = document.getElementById('rotaChangelogContent'); if (content) content.innerHTML = changesHtml();
    }).catch(function(e){
      console.error('[BOLD Lab] rota changelog load failed', e);
      changesFailed = true; changesLoading = false;
      var content = document.getElementById('rotaChangelogContent'); if (content) content.innerHTML = changesHtml();
    });
  }
  function render(){
    if (!user) return;
    hideResourceHint();
    var season = seasons.filter(function(s){ return s.publicationState === 'published'; })[0] || seasons[0];
    document.getElementById('rotaMeta').textContent = season ? [season.label, season.regularTime].filter(Boolean).join(' · ') : '';
    var meetingTab = tab === 'upcoming' || tab === 'archive';
    var ordered = meetings.filter(function(m){ return archive ? past(m) : !past(m); })
      .sort(function(a,b){
        return archive ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date);
      });
    var filtered = ordered.filter(function(m){
      return !search || slots.some(function(s){ return s.meetingId === m.date && ((isDiscussion(s) ? 'BOLD' : name(s.presenterSlackId, s.legacyName)) + ' ' + s.topic).toLowerCase().includes(search); });
    });
    if (pendingJump && !search) {
      var linkedIndex = filtered.findIndex(function(m){ return m.date === selectedDate; });
      if (linkedIndex >= visibleCount) visibleCount = linkedIndex + 1;
    }
    var visible = filtered.slice(0, visibleCount);
    var remaining = filtered.length - visible.length;
    var more = remaining ? '<div class="rota-more"><span>Showing ' + visible.length + ' of ' + filtered.length + ' meetings</span><button type="button" class="btn-text" data-action="moreMeetings">Show ' + Math.min(10, remaining) + ' more</button></div>' : '';
    var notice = meetingTab && access && !access.eligible && !POOL ? '<p class="rota-alert">BOLD-internal members and above can present. Everyone with Events access can view released meeting details.</p>' : '';
    var pendingSwaps = access ? (access.swaps || []).filter(function(s){ return s.status === 'pending'; }) : [];
    var meetingList = (filtered.length ? visible.map(meetingHtml).join('') + more : '<p>' + (search ? 'No meetings match.' : archive ? 'No past meetings yet.' : 'No upcoming meetings.') + '</p>');
    var offered = (access && access.offers || []).filter(function(o){ return o.mine; }).map(function(o){ return { o: o, s: slots.filter(function(s){ return s.id === o.slotId; })[0] }; }).filter(function(x){ return x.s; });
    var content = meetingTab ? notice +
      (offered.length ? '<section class="rota-pending"><h2>Offered to you</h2><ul>' + offered.map(function(x){ var m = meetings.filter(function(y){ return y.date === x.s.meetingId; })[0]; return '<li>' + esc(fmt(m && m.onDate || x.s.meetingId) + ', ' + slotLabel(x.s)) + ' · ' + answerHtml(x.o) + '</li>'; }).join('') + '</ul></section>' : '') +
      (pendingSwaps.length ? '<section class="rota-pending"><h2>Pending swaps</h2><ul>' + pendingSwaps.map(function(s){ return '<li>' + esc(s.slotId + ' ↔ ' + s.otherSlotId) + ' · Slack: ' + esc(s.notificationState || 'queued') + (s.requesterSlackId === access.slackId ? ' <button type="button" class="btn-text" data-action="cancelSwap" data-id="' + esc(s.id) + '">Cancel request</button>' + (s.notificationState === 'failed' ? ' <button type="button" class="btn-text" data-action="retrySwap" data-id="' + esc(s.id) + '">Retry message</button>' : '') : ' · Respond in Slack') + '</li>'; }).join('') + '</ul></section>' : '') + meetingList
      : tab === 'organisers' ? organisersHtml() : infoHtml();
    body.innerHTML = '<div id="rotaPanel"></div>' + content;
    body.hidden = false; text('');
    if (BOLD.photo) BOLD.photo.mountMany(body.querySelectorAll('.rota-avatar[data-id]'));
    if (panel) document.getElementById('rotaPanel').innerHTML = panel;
    if (showDeclined && tab === 'organisers') {
      var declinedList = document.getElementById('rota-declined');
      if (declinedList && declinedList.scrollIntoView) { declinedList.scrollIntoView({ block: 'start' }); showDeclined = false; }
    }
    if (pendingJump && meetingTab) {
      var target = selectedSlot && document.getElementById('slot-' + selectedDate + '-' + selectedSlot) || document.getElementById('date-' + selectedDate);
      if (target) { target.scrollIntoView({ block: 'center' }); pendingJump = false; }
    }
  }
  function refresh(){
    if (!user || busy) return;
    text('Loading…');
    // One call for who they are and the rota; the projects (for linking a talk) alongside it.
    return Promise.all([call('Page'), db.collection('projectWorkspaces').get().catch(function(){ return { docs: [] }; })]).then(function(v){
      access = v[0].data.access;
      var info = access.seriesId ? db.collection('eventSeries').doc(access.seriesId).get().then(function(doc){ return { description: doc.exists ? doc.data().description || '' : '' }; }).catch(function(){ return { failed: true }; }) : Promise.resolve({ description: '' });
      return info.then(function(seriesInfo){ return { snapshot: v[0].data.snapshot, projects: v[1], info: seriesInfo }; });
    }).then(function(v){
      var snapshot = v.snapshot;
      meetings = snapshot.meetings || [];
      var linkedMeeting = selectedDate && meetings.filter(function(m){ return m.date === selectedDate; })[0];
      if (linkedMeeting) { tab = past(linkedMeeting) ? 'archive' : 'upcoming'; archive = tab === 'archive'; }
      if (tab === 'organisers' && !access.admin) tab = 'upcoming';
      archive = tab === 'archive'; updateTabs();
      slots = snapshot.slots || [];
      members = snapshot.members || [];
      seasons = snapshot.seasons || [];
      projects = v.projects.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); });
      seriesDescription = v.info.description || ''; seriesInfoFailed = !!v.info.failed;
      people = access.people || []; render();
      if (tab === 'organisers' && (!changesLoaded || changesFailed)) loadChangelog(false);
    }).catch(function(e){ console.error('[BOLD Lab] rota load failed', e); text('Could not load the rota. ' + (e.message || 'Try again.')); });
  }
  function showPanel(html){ panel = '<div class="rota-panel">' + html + '<button type="button" class="btn-text" data-action="close">Cancel</button></div>'; render(); document.getElementById('rotaPanel').scrollIntoView({ block: 'nearest' }); }
  function projectOptions(selected){
    var email = user && user.email ? user.email.toLowerCase() : '';
    var mine = projects.filter(function(p){ return access && (p.members || []).map(function(x){ return String(x).toLowerCase(); }).includes(email) || p.id === selected; });
    return '<option value="">No project</option>' + mine.map(function(p){ return '<option value="' + esc(p.id) + '"' + (p.id === selected ? ' selected' : '') + '>' + esc(p.title || p.id) + '</option>'; }).join('');
  }
  function openAction(action, s, focusField){
    if (action === 'configureSlot') {
      showPanel('<h2>Configure ' + esc(slotLabel(s)) + '</h2><form id="rotaForm" data-submit="ConfigureSlot" data-id="' + esc(s.id) + '" data-draft-scope="rota:ConfigureSlot:' + esc(s.id) + '"><label>Slot type <select name="slotType"><option value="presentation"' + (isDiscussion(s) ? '' : ' selected') + '>Presenter</option><option value="discussion"' + (isDiscussion(s) ? ' selected' : '') + '>BOLD group discussion</option></select></label><label>Discussion title <input name="topic" maxlength="140" value="' + esc(s.topic || '') + '" placeholder="e.g. Outer Loop"></label><p class="event-form-hint">BOLD discussions have no assigned presenter and cannot be claimed or swapped. Choosing Presenter again clears the discussion title.</p><button type="submit">Save slot</button></form>');
      return;
    }
    if (action === 'edit' && PAPER) {
      showPanel('<h2>Edit paper</h2><form id="rotaForm" data-submit="Edit" data-id="' + esc(s.id) + '" data-draft-scope="rota:Edit:' + esc(s.id) + '"><label>Paper title <input name="topic" maxlength="300" value="' + esc(s.topic || '') + '"></label>' +
        '<label>Link to the paper <input name="paperUrl" type="url" maxlength="2000" value="' + esc(s.paperUrl || '') + '" placeholder="https://…"></label>' +
        '<label>Abstract <textarea name="abstract" class="md-field no-tags" maxlength="5000" rows="6">' + esc(s.abstract || '') + '</textarea></label>' +
        '<label>Why this paper <textarea name="why" class="no-tags rota-short" maxlength="600" rows="2" placeholder="1–2 sentences that explain why you like this paper">' + esc(s.why || '') + '</textarea></label>' +
        (access.admin && !mine(s) ? POOL ? '<label>Note (optional) <textarea name="auditNote" class="rota-short" maxlength="300"></textarea></label>' : '<label>Correction note <textarea name="auditNote" required maxlength="300"></textarea></label>' : '') + '<button type="submit">Save</button></form>');
      if (['topic', 'paperUrl', 'abstract', 'why'].includes(focusField)) document.getElementById('rotaForm').elements[focusField].focus({ preventScroll: true });
      return;
    }
    if (action === 'edit') {
      showPanel('<h2>Edit talk</h2><form id="rotaForm" data-submit="Edit" data-id="' + esc(s.id) + '" data-draft-scope="rota:Edit:' + esc(s.id) + '"><label>Title <input name="topic" maxlength="140" value="' + esc(s.topic || '') + '"></label><label>Project <select name="projectId">' + projectOptions(s.projectId) + '</select></label><label>Slides URL <input name="slidesUrl" type="url" value="' + esc(s.slidesUrl || '') + '" placeholder="https://…"></label>' + (access.admin && !mine(s) ? '<label>Correction note <textarea name="auditNote" required maxlength="300"></textarea></label>' : '') + '<button type="submit">Save</button></form>');
      if (['topic', 'projectId', 'slidesUrl'].includes(focusField)) document.getElementById('rotaForm').elements[focusField].focus({ preventScroll: true });
    }
    if (action === 'move') {
      var others = slots.filter(function(x){ return x.id !== s.id && !isDiscussion(x) && !x.pendingActionId; }).sort(function(x, y){ return x.meetingId.localeCompare(y.meetingId) || x.slotNumber - y.slotNumber; });
      var upcomingFirst = others.filter(function(x){ return !past(meetings.filter(function(m){ return m.date === x.meetingId; })[0]); });
      var targets = upcomingFirst.concat(others.filter(function(x){ return upcomingFirst.indexOf(x) === -1; }).reverse());
      showPanel('<h2>Move ' + esc(name(s.presenterSlackId, s.legacyName)) + '</h2><form id="rotaForm" data-submit="Move" data-id="' + esc(s.id) + '" data-draft-scope="rota:Move:' + esc(s.id) + '">' +
        '<label>To <select name="otherSlotId" required>' + targets.map(function(x){ var taken = x.presenterSlackId || x.legacyName || x.legacyMemberId;
          return '<option value="' + esc(x.id) + '">' + esc(fmt(x.meetingId) + ' · Slot ' + x.slotNumber + ' · ' + (taken ? name(x.presenterSlackId, x.legacyName) : 'Open')) + '</option>'; }).join('') + '</select></label>' +
        '<p class="event-form-hint">They take their ' + (PAPER ? 'paper' : 'talk') + ' with them. Whoever has that slot takes this one. Nobody is messaged.</p><button type="submit"' + disabled(targets.length, 'No other slot to move to') + '>Move presenter</button></form>');
    }
    if (action === 'announce') {
      var session = meetings.filter(function(x){ return x.date === s.meetingId; })[0] || {};
      var londonToday = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/London' }).slice(0, 10);
      var draftText = BoldRotas.announcement(PAGE, { name: name(s.presenterSlackId, s.legacyName), title: s.topic, paperUrl: s.paperUrl, abstract: s.abstract, why: s.why }, session.onDate || s.meetingId, londonToday);
      showPanel('<h2>Announcement for ' + esc(fmt(session.onDate || s.meetingId)) + '</h2><label>Change it as you like <textarea id="rotaAnnounce" class="no-tags rota-announce" rows="12">' + esc(draftText) + '</textarea></label>' +
        '<p class="event-form-hint">Nothing is sent from here. Copy it and post it in Slack yourself; type the @ before a name again there to tag them.</p><div id="rotaAnnounceCopy">' + BOLD.copyBoxHtml(draftText) + '</div>');
    }
    if (action === 'recuse') showPanel('<h2>Decline slot</h2><form id="rotaForm" data-submit="Recuse" data-id="' + esc(s.id) + '" data-draft-scope="rota:Recuse:' + esc(s.id) + '"><label>' + (ARRANGED ? 'Reason (seen by the organisers)' : 'Reason (private)') + ' <textarea name="reason" required maxlength="2000"></textarea></label><button type="submit">Decline slot</button></form>');
    if (action === 'swap') {
      var sources = ownSlots();
      showPanel('<h2>Request swap</h2><p>Ask ' + esc(name(s.presenterSlackId)) + ' to swap their ' + esc(fmt(s.meetingId)) + ' slot with yours. They can confirm or decline in Slack.</p><form id="rotaForm" data-submit="RequestSwap" data-id="' + esc(s.id) + '" data-draft-scope="rota:RequestSwap:' + esc(s.id) + '"><label>Your slot <select name="slotId" required>' + sources.map(function(x){ return '<option value="' + esc(x.id) + '">' + esc(fmt(x.meetingId) + ' · Slot ' + x.slotNumber) + '</option>'; }).join('') + '</select></label><button type="submit"' + disabled(sources.length && !(access && access.preview), access && access.preview ? 'Changes are unavailable in the local preview' : 'No upcoming slot to swap') + '>Send request</button></form>');
    }
    if (action === 'outcome') showPanel('<h2>Presentation outcome</h2><form id="rotaForm" data-submit="Outcome" data-id="' + esc(s.id) + '" data-draft-scope="rota:Outcome:' + esc(s.id) + '"><label>Outcome <select name="outcome">' + ['unconfirmed','presented','did-not-present'].map(function(v){ return '<option value="' + v + '"' + (s.outcome === v ? ' selected' : '') + '>' + v + '</option>'; }).join('') + '</select></label><button type="submit">Save</button></form>');
    if (action === 'assign') {
      // Whoever presents on this rota (anyone in the roster, where organisers set the presenters) and isn't on
      // another slot that day, by name.
      var taken = slots.filter(function(x){ return x.meetingId === s.meetingId && x.id !== s.id; }).map(function(x){ return x.presenterSlackId; });
      var roster = people.filter(function(p){ return (POOL || p.eligible || p.slackId === s.presenterSlackId) && taken.indexOf(p.slackId) === -1; }).sort(function(x, y){ return String(x.name).localeCompare(String(y.name)); });
      showPanel('<h2>Presenter on ' + esc(fmt(s.meetingId)) + ' · ' + esc(slotLabel(s)) + '</h2><form id="rotaForm" data-submit="Assign" data-id="' + esc(s.id) + '" data-draft-scope="rota:Assign:' + esc(s.id) + '">' +
        '<label>From the roster <select name="presenterSlackId"><option value="">Nobody</option>' + roster.map(function(p){ return '<option value="' + esc(p.slackId) + '"' + (p.slackId === s.presenterSlackId ? ' selected' : '') + '>' + esc(p.name || p.slackId) + '</option>'; }).join('') + '</select></label>' +
        '<label>Or someone outside it, by name <input name="name" maxlength="120" value="' + esc(s.presenterSlackId ? '' : s.legacyName || '') + '"></label>' +
        '<p class="event-form-hint">They are on the slot at once, with nothing to accept. Nobody and no name opens the slot. A new presenter starts with no ' + (PAPER ? 'paper' : 'talk') + '. On a meeting already held, they are recorded as having presented.</p><button type="submit">Save presenter</button></form>');
      return;
    }
    if (action === 'offer') {
      var options = members.filter(function(m){ return m.active && !slots.some(function(x){ return x.meetingId === s.meetingId && x.presenterSlackId === m.id; }); });
      showPanel('<h2>Offer slot</h2><form id="rotaForm" data-submit="OfferShort" data-id="' + esc(s.id) + '" data-draft-scope="rota:OfferShort:' + esc(s.id) + '"><label>Presenter <select name="recipientSlackId" required>' + options.map(function(m){ return '<option value="' + esc(m.id) + '">' + esc(name(m.id)) + '</option>'; }).join('') + '</select></label><button type="submit"' + disabled(options.length, 'No available registered presenter') + '>Send offer</button></form>');
    }
  }
  function syncMenu(menu){
    if (!menu) return;
    var open = menu.classList.contains('is-open') || menu.matches(':hover') || menu.contains(document.activeElement);
    menu.querySelector('.rota-actions-trigger').setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  function closeMenus(except){
    body.querySelectorAll('.rota-actions.is-open').forEach(function(menu){
      if (menu !== except) { menu.classList.remove('is-open'); syncMenu(menu); }
    });
  }
  body.addEventListener('pointerover', function(e){
    syncMenu(e.target.closest('.rota-actions'));
    var target = e.target.closest('[data-rota-hint]');
    if (target) showResourceHint(target);
  });
  body.addEventListener('pointerout', function(e){
    var menu = e.target.closest('.rota-actions');
    if (menu && !menu.contains(e.relatedTarget)) setTimeout(function(){ syncMenu(menu); }, 0);
    var hinted = e.target.closest('[data-rota-hint]');
    if (hinted && !hinted.contains(e.relatedTarget)) hideResourceHint();
  });
  body.addEventListener('focusin', function(e){
    syncMenu(e.target.closest('.rota-actions'));
    var target = e.target.closest('[data-rota-hint]');
    if (target) showResourceHint(target);
  });
  body.addEventListener('focusout', function(e){
    var menu = e.target.closest('.rota-actions');
    if (menu) setTimeout(function(){ syncMenu(menu); }, 0);
    if (e.target.closest('[data-rota-hint]')) hideResourceHint();
  });
  body.addEventListener('keydown', function(e){
    if (e.key !== 'Escape') return;
    var menu = e.target.closest('.rota-actions');
    if (!menu) return;
    closeMenus();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    syncMenu(menu);
  });
  body.addEventListener('click', function(e){
    var trigger = e.target.closest('.rota-actions-trigger');
    if (trigger) {
      var menu = trigger.closest('.rota-actions');
      closeMenus(menu); menu.classList.add('is-open'); syncMenu(menu); return;
    }
    closeMenus();
    var button = e.target.closest('[data-action]'); if (!button || button.disabled || busy) return;
    if (button.closest('.rota-actions')) button.blur();
    var action = button.dataset.action, s = slots.filter(function(x){ return x.id === button.dataset.id; })[0];
    if (action === 'moreMeetings') { visibleCount += 10; render(); return; }
    if (action === 'moreChangelog') { loadChangelog(true); return; }
    if (action === 'close') { panel = null; render(); return; }
    if (action === 'cancelSwap') { act('CancelSwap', { id: button.dataset.id }); return; }
    if (action === 'answerOffer') { act('AnswerOffer', { id: button.dataset.id, decision: button.dataset.decision }); return; }
    if (action === 'cancelOffer') { act('CancelOffer', { id: button.dataset.pending }); return; }
    if (action === 'retrySwap') { act('RetrySwap', { id: button.dataset.id }); return; }
    if (action === 'claim') { act('Claim', { slotId: s.id }); return; }
    if (action === 'tellPending') {
      var pendingMeeting = meetings.filter(function(x){ return x.date === button.dataset.date; })[0];
      if (!pendingMeeting) return;
      BOLD.confirmAction({ title: 'Tell them of the changes on ' + fmt(pendingMeeting.onDate || pendingMeeting.date) + '?', go: 'Tell them', effects: untoldOf(pendingMeeting) })
        .then(function(ok){ if (ok) act('TellAssigned', { date: pendingMeeting.date }); });
      return;
    }
    if (action === 'deleteSlot') {
      // Untouched: gone at once, as before. Otherwise it asks: someone may lose their slot.
      var onIt = s.presenterSlackId || s.legacyName || s.legacyMemberId;
      if (s.revision === 0 && !onIt) { act('DeleteSlot', { slotId: s.id }); return; }
      // Nobody is told of a meeting in a draft, which only its organisers see.
      var itsMeeting = meetings.filter(function(x){ return x.date === s.meetingId; })[0];
      var tellThem = !!s.presenterSlackId && s.presenterSlackId !== access.slackId && future(itsMeeting) && !isDraft(itsMeeting);
      BOLD.confirmAlways({ title: 'Remove ' + slotLabel(s).toLowerCase() + ' on ' + fmt(s.meetingId) + '?', go: 'Remove slot',
        effects: [onIt ? 'Take ' + name(s.presenterSlackId, s.legacyName) + ' off the rota for that date, with their ' + (PAPER ? 'paper' : 'talk') : 'Remove this slot from the rota']
          .concat(tellThem ? [{ key: 'tell', text: 'Tell ' + name(s.presenterSlackId) + ' they no longer present that day' }] : []) })
        .then(function(ok){ if (ok) act('DeleteSlot', Object.assign({ slotId: s.id }, ok.skip && ok.skip.tell ? { tell: false } : {})); });
      return;
    }
    if (action === 'deleteMeeting') {
      var removeDate = button.dataset.date;
      BOLD.confirmAlways({ title: 'Remove the meeting on ' + fmt(removeDate) + '?', go: 'Remove meeting', effects: ['Remove this meeting and its untouched open slots from the rota'] })
        .then(function(ok){ if (ok) act('DeleteMeeting', { date: removeDate }); });
      return;
    }
    if (action === 'skipMeeting') {
      var skipDate = button.dataset.date;
      var skipMeeting = meetings.filter(function(m){ return m.date === skipDate; })[0];
      BOLD.confirmAction({ title: 'Skip the meeting on ' + fmt(skipMeeting && skipMeeting.onDate || skipDate) + '?', go: 'Skip meeting', always: true,
        effects: ['Mark this occurrence as skipped on the rota and BOLD Calendar', 'If BOLD.OS manages its Google Calendar invite, Google may cancel this occurrence and email guests', 'If the invite is managed outside BOLD.OS, its owner must cancel that occurrence separately'] })
        .then(function(ok){ if (ok) { busy = true; text('Saving…'); moveCall(skipDate).then(function(result){
          busy = false;
          return refresh().then(function(){ if (result.data && result.data.error) text('Saved on BOLD.OS, but Google Calendar said: ' + result.data.error); });
        }).catch(function(e){ busy = false; text(e.message || 'Could not skip the meeting.'); }); } });
      return;
    }
    // Asking to present: the organisers are messaged, so it asks first; so does their answer, which whoever asked is told.
    if (action === 'ask') {
      BOLD.confirmAction({ title: 'Ask to present on ' + fmt(s.meetingId) + '?', go: 'Ask to present', effects: ['Send the organisers of ' + THE + ' a Slack message asking them to approve or decline'] })
        .then(function(ok){ if (ok) act('Ask', { action: 'ask', slotId: s.id }); });
      return;
    }
    if (action === 'askWithdraw') { act('Ask', { action: 'withdraw', slotId: s.id }); return; }
    if (action === 'askDecide') {
      var asker = button.dataset.slack, approve = button.dataset.do === 'approve';
      var rest = ((access.pool || {}).asks || []).filter(function(x){ return x.slotId === s.id && x.slackId !== asker; }).length;
      BOLD.confirmAction(approve
        ? { title: 'Have ' + name(asker) + ' present on ' + fmt(s.meetingId) + '?', go: 'Approve', effects: ['Put ' + name(asker) + ' on the slot, and in the presenter pool', 'Send ' + name(asker) + ' a Slack message that they present']
            .concat(rest ? ['Send the ' + (rest === 1 ? 'other person' : rest + ' others') + ' who asked for this date a Slack message that someone else presents'] : []) }
        : { title: 'Decline ' + name(asker) + '’s request to present on ' + fmt(s.meetingId) + '?', go: 'Decline', effects: ['Send ' + name(asker) + ' a Slack message that their request wasn’t taken up'] })
        .then(function(ok){ if (ok) act('Ask', { action: button.dataset.do, slotId: s.id, slackId: asker }); });
      return;
    }
    if (action === 'pool') { act('Pool', Object.assign({ action: button.dataset.do }, button.dataset.slack ? { slackId: button.dataset.slack } : {})); return; }
    if (action === 'poolAdd') {
      var inPool = access.pool && access.pool.members || [];
      var outside = people.filter(function(p){ return inPool.indexOf(p.slackId) === -1; }).sort(function(x, y){ return String(x.name).localeCompare(String(y.name)); });
      showPanel('<h2>Add to the presenter pool</h2><form id="rotaForm" data-submit="Pool"><input type="hidden" name="action" value="add"><label>Who <select name="slackId" required>' + outside.map(function(p){ return '<option value="' + esc(p.slackId) + '">' + esc(p.name || p.slackId) + '</option>'; }).join('') + '</select></label><button type="submit"' + disabled(outside.length, 'Everyone in the roster is in the pool') + '>Add to pool</button></form>'); return;
    }
    if (action === 'poolAddRole') {
      showPanel('<h2>Add everyone with a role</h2><form id="rotaForm" data-submit="Pool"><input type="hidden" name="action" value="addRole"><label>Role <select name="role" required>' + (access.pool && access.pool.roles || []).map(function(r){ return '<option value="' + esc(r) + '"' + (r === 'PhD student' ? ' selected' : '') + '>' + esc(r) + '</option>'; }).join('') + '</select></label><p class="event-form-hint">Adds every BOLD-internal member and above with that role who isn’t in the pool yet. Add anyone else one by one.</p><button type="submit">Add them</button></form>'); return;
    }
    if (action === 'draftNew') {
      showPanel('<h2>Draw a rota from the pool</h2><form id="rotaForm" data-submit="Draft"><input type="hidden" name="action" value="draw"><label>Name <input name="label" required maxlength="120" placeholder="e.g. Spring 2027"></label><label>First date <input type="date" name="start" required></label><label>Spare weeks at the end <input type="number" name="spare" min="0" max="12" step="1" required value="1"></label><p class="event-form-hint">One meeting a week from the first date, for everyone in the pool. A spare week leaves room to push presenters back after a skipped meeting.</p><button type="submit">Draw draft</button></form>'); return;
    }
    if (action === 'draftAgain' || action === 'draftDiscard' || action === 'draftPublish') {
      var draftId = button.dataset.season, draftSeason = seasons.filter(function(x){ return x.id === draftId; })[0] || {}, draftName = draftSeason.label || 'this draft';
      var count = meetings.filter(function(m){ return m.seasonId === draftId; }).length;
      var ask = action === 'draftPublish'
        ? BOLD.confirmAction({ title: 'Publish “' + draftName + '”?', go: 'Publish rota', always: true, effects: ['Show its ' + count + ' meeting' + (count === 1 ? '' : 's') + ' and who presents at each to everyone who sees ' + THE, { key: 'tell', text: 'Send each presenter a Slack message with their date' }, 'It can’t be made a draft again: change it on the rota from then on'] })
        : BOLD.confirmAlways(action === 'draftAgain' ? { title: 'Draw “' + draftName + '” again?', go: 'Draw again', effects: ['Draw a new order from the pool, from the same first date (the next one, if that has passed)', 'Whatever you rearranged in this draft is lost'] }
          : { title: 'Discard “' + draftName + '”?', go: 'Discard draft', effects: ['Remove this draft and its ' + count + ' meeting' + (count === 1 ? '' : 's') + '. Nobody else has seen them'] });
      ask.then(function(ok){ if (ok) act('Draft', Object.assign({ action: action === 'draftPublish' ? 'publish' : action === 'draftAgain' ? 'draw' : 'discard', seasonId: draftId },
        action === 'draftPublish' && ok.skip && ok.skip.tell ? { tell: false } : {})); });
      return;
    }
    if (action === 'draftTell') {
      var tellId = button.dataset.season;
      var tellSeason = seasons.filter(function(x){ return x.id === tellId; })[0] || {}, tellName = tellSeason.label || 'this rota';
      BOLD.confirmAction({ title: 'Tell the presenters of “' + tellName + '”?', go: 'Send messages', always: true,
        effects: [tellSeason.told === 'skipped' ? 'Send each presenter still to come a Slack message with their date' : 'Send a Slack message with their date to each presenter still to come who hasn’t been told. Whoever was told already gets nothing more'] })
        .then(function(ok){ if (ok) act('Draft', { action: 'tell', seasonId: tellId }); });
      return;
    }
    if (action === 'shift') {
      var shiftDate = button.dataset.date;
      BOLD.confirmAlways({ title: 'Push presenters back a week from ' + fmt(shiftDate) + '?', go: 'Push back', effects: ['Everyone presenting on this date and after presents a week later, with their ' + (PAPER ? 'paper' : 'talk') + ', up to the first meeting with nobody on it', 'This meeting’s slots open', 'Nobody is messaged'] })
        .then(function(ok){ if (ok) act('Shift', { date: shiftDate }); });
      return;
    }
    if (action === 'leave') { act('Leave', {}); return; }
    if (action === 'editSeries') {
      var back = PAGE + (tab === 'upcoming' ? '' : '?tab=' + tab);
      location.href = 'series.html?series=' + encodeURIComponent(access.seriesId) + '&edit=1&back=' + encodeURIComponent(back);
      return;
    }
    if (action === 'seriesVisibility') {
      var release = access.seriesHidden;
      BOLD.confirmAction({ title: release ? 'Release the ' + ONE + ' series?' : 'Hide the ' + ONE + ' series?', go: release ? 'Release series' : 'Hide series',
        effects: release ? ['Show the series and every meeting in Events, the Calendar and the rota to everyone with Events access']
          : ['Hide the series and every meeting from Events, the Calendar and the rota'], always: true
      }).then(function(ok){ if (ok) actSeries(release ? 'release' : 'hide'); });
      return;
    }
    if (action === 'register') { act('Register', {}); return; }
    if (action === 'season') {
      var season = seasons[0] || {};
      showPanel('<h2>Season details</h2><form id="rotaForm" data-submit="SaveSeason" data-draft-scope="rota:SaveSeason:' + esc(season.id || 'new') + '"><label>Season ID <input name="id" required pattern="[a-z0-9-]+" value="' + esc(season.id || '') + '"></label><label>Label <input name="label" required value="' + esc(season.label || '') + '"></label><label>Regular time <input name="regularTime" value="' + esc(season.regularTime || '') + '"></label><label>Location <input name="location" value="' + esc(season.location || '') + '"></label><label>Rotation description <textarea name="rotationDescription">' + esc(season.rotationDescription || '') + '</textarea></label><label>Visibility <select name="publicationState"><option value="draft"' + (season.publicationState === 'draft' ? ' selected' : '') + '>Hidden draft</option><option value="published"' + (season.publicationState === 'published' ? ' selected' : '') + '>Published</option></select></label><button type="submit">Save season</button></form>'); return;
    }
    if (action === 'meeting') {
      var m = button.dataset.date ? meetings.filter(function(x){ return x.date === button.dataset.date; })[0] || {} : {};
      var count = slots.filter(function(x){ return x.meetingId === m.date; }).length || 3;
      showPanel('<h2>' + (m.date ? 'Edit meeting' : 'Add meeting') + '</h2><form id="rotaForm" data-submit="SaveMeeting" data-draft-scope="rota:SaveMeeting:' + esc(m.date || 'new') + '"><label>Date <input type="date" name="date" required' + (m.date ? ' readonly' : '') + ' value="' + esc(m.date || '') + '"></label><p class="event-form-hint" id="rotaExistingMeetingNotice" role="status" hidden></p><label>Season <select name="seasonId">' + seasons.map(function(x){ return '<option value="' + esc(x.id) + '"' + (x.id === m.seasonId ? ' selected' : '') + '>' + esc(x.label || x.id) + '</option>'; }).join('') + '</select></label><label>Meeting slots <input type="number" name="slotCount" min="1" max="12" step="1" required value="' + count + '"></label><p class="event-form-hint">Reducing the count removes only unclaimed, untouched presentation slots.</p>' + (POOL && !m.date ? '<p class="event-form-hint">A past date records a meeting already held.</p>' : '') + '<label>Location <input name="location" value="' + esc(m.location || '') + '"></label><button type="submit">Save meeting</button></form>'); return;
    }
    if (s) openAction(action, s, button.dataset.focus);
  });
  body.addEventListener('submit', function(e){
    if (e.target.id !== 'rotaForm') return; e.preventDefault();
    var f = e.target, data = Object.fromEntries(new FormData(f).entries());
    if (f.dataset.submit === 'SaveMeeting') data.slotCount = Number(data.slotCount);
    if (f.dataset.submit === 'Draft') data.spare = Number(data.spare);
    var s = slots.filter(function(x){ return x.id === f.dataset.id; })[0];
    if (s && f.dataset.submit === 'Move') {
      var other = slots.filter(function(x){ return x.id === data.otherSlotId; })[0];
      data.slotId = s.id; data.revision = s.revision; data.otherRevision = other ? other.revision : -1;
    }
    else if (s && f.dataset.submit === 'RequestSwap') data.otherSlotId = s.id;
    else if (s) { data.slotId = s.id; data.revision = s.revision; }
    // The form opens with the slot's presenter in one field: with both filled, the other is the one just given.
    if (s && f.dataset.submit === 'Assign' && data.presenterSlackId && data.name) { if (s.presenterSlackId) data.presenterSlackId = ''; else if (s.legacyName) data.name = ''; }
    if (f.dataset.submit === 'RequestSwap') {
      BOLD.confirmAction({ title: 'Request a swap with ' + name(s.presenterSlackId) + '?', go: 'Send request', effects: ['Send ' + name(s.presenterSlackId) + ' a Slack message asking them to confirm or decline the swap'] }).then(function(ok){ if (ok) act('RequestSwap', data); });
      return;
    }
    if (f.dataset.submit === 'Recuse' && ARRANGED) {
      BOLD.confirmAction({ title: 'Decline your slot on ' + fmt(s.meetingId) + '?', go: 'Decline slot', effects: ['Open the slot' + (PAPER ? ' and clear your paper from it' : ''), 'Tell the organisers the slot is open: they read your reason on the rota'] }).then(function(ok){ if (ok) act('Recuse', data); });
      return;
    }
    if (s && f.dataset.submit === 'Assign') {
      // Whoever is put on a slot of a meeting to come, or taken off it, is told: it asks first, and can be left out.
      var mt = meetings.filter(function(x){ return x.date === s.meetingId; })[0], on = data.presenterSlackId || '', off = s.presenterSlackId || '', me = access.slackId;
      // Nobody is told of a meeting in a draft: its presenters are told as it's published.
      var told = !future(mt) || isDraft(mt) || on === off ? [] : [on && on !== me ? 'Tell ' + name(on) + ' they present on ' + fmt(s.meetingId) : '', off && off !== me ? 'Tell ' + name(off) + ' they no longer present that day' : ''].filter(Boolean);
      if (told.length) {
        BOLD.confirmAction({ title: 'Change who presents on ' + fmt(s.meetingId) + '?', go: 'Save presenter', effects: [{ key: 'tell', text: told.join(', and ') }] })
          .then(function(ok){ if (ok) act('Assign', Object.assign(data, ok.skip && ok.skip.tell ? { tell: false } : {})); });
        return;
      }
    }
    if (f.dataset.submit === 'OfferShort') {
      BOLD.confirmAction({ title: 'Offer this slot to ' + name(data.recipientSlackId) + '?', go: 'Send offer', effects: ['Tell ' + name(data.recipientSlackId) + ' on BOLD.OS and Slack, as they chose: they accept or decline it on the rota, in their To do or in Slack', 'Hold the slot for them until they answer, for up to 7 days'] }).then(function(ok){ if (ok) act('OfferShort', data); });
      return;
    }
    act(f.dataset.submit, data);
  });
  body.addEventListener('input', function(e){
    // The announcement's copy box holds what the organiser has typed.
    if (e.target && e.target.id === 'rotaAnnounce') {
      var box = document.getElementById('rotaAnnounceCopy');
      if (box) box.innerHTML = BOLD.copyBoxHtml(e.target.value);
      return;
    }
    var input = e.target, form = input && input.form;
    if (!form || form.id !== 'rotaForm' || form.dataset.submit !== 'SaveMeeting' || input.name !== 'date' || input.readOnly) return;
    var existing = meetings.filter(function(m){ return m.date === input.value; })[0];
    var previousExisting = form.dataset.existingMeetingDate;
    var notice = form.querySelector('#rotaExistingMeetingNotice');
    if (notice) {
      notice.textContent = existing ? 'You’re editing an existing meeting. Saving will update its season, location and slot count.' : '';
      notice.hidden = !existing;
    }
    if (existing && previousExisting !== existing.date) {
      if (!previousExisting) form.dataset.newMeetingDraft = JSON.stringify({ seasonId: form.elements.seasonId.value, slotCount: form.elements.slotCount.value, location: form.elements.location.value });
      form.elements.seasonId.value = existing.seasonId;
      form.elements.slotCount.value = slots.filter(function(s){ return s.meetingId === existing.date; }).length || 3;
      form.elements.location.value = existing.location || '';
    } else if (!existing && previousExisting && form.dataset.newMeetingDraft) {
      var draft = JSON.parse(form.dataset.newMeetingDraft);
      form.elements.seasonId.value = draft.seasonId;
      form.elements.slotCount.value = draft.slotCount;
      form.elements.location.value = draft.location;
    }
    form.dataset.existingMeetingDate = existing ? existing.date : '';
  });
  document.querySelector('.rota-tabs').addEventListener('click', function(e){
    var button = e.target.closest('.rota-tab');
    if (button) setTab(button.dataset.tab);
  });
  document.querySelector('.rota-tabs').addEventListener('keydown', function(e){
    var button = e.target.closest('.rota-tab');
    if (!button) return;
    var step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    var available = tabs.filter(function(name){ return name !== 'organisers' || access && access.admin; });
    setTab(available[(available.indexOf(button.dataset.tab) + step + available.length) % available.length], true);
  });
  document.getElementById('rotaSearch').addEventListener('input', function(e){
    search = e.target.value.toLowerCase().trim(); visibleCount = 10;
    if (search && tab !== 'upcoming' && tab !== 'archive') setTab('upcoming'); else render();
  });
  function act(name, data){
    busy = true; text('Saving…');
    call(name, data).then(function(){ busy = false; panel = null; refresh(); }).catch(function(e){ busy = false; text(e.message || 'Could not save. Reload and try again.'); });
  }
  function actSeries(action){
    busy = true; text('Saving…');
    seriesCall(action, access.seriesId).then(function(){ busy = false; refresh(); }).catch(function(e){ busy = false; text(e.message || 'Could not change series visibility. Reload and try again.'); });
  }
  BOLD.onUser(function(u){ user = u; if (!u) { body.hidden = true; text('Sign in to view the rota.'); return; } refresh(); });
})();
