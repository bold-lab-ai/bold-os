// What authors.js (shared with the board) reads: the roster and a lookup in it.
var state = { people: [] };
function personByEmail(email){
  return email ? state.people.filter(function(p){ return p.email === email; })[0] || null : null;
}
function escapeHtml(s){ return BOLD.escapeHtml(s); }

// Display only. The server rechecks the caller's identity and project access.
// The management sources match canEditCard, independent of commitment labels.
function projectManagementSource(card, email){
  if (typeof email !== 'string' || !email) return '';
  var matches = function(e){ return typeof e === 'string' && e.toLowerCase() === email.toLowerCase(); };
  if (matches(card.submittedBy && card.submittedBy.email)) return 'registered this project';
  if ((card.authorEmails || []).some(matches)) return 'author';
  return '';
}

// Production must opt in. A page-only preview may share the live database,
// so check both the build marker and exact page address before making a link.
function projectLogbookControl(env, card, ws, key, email, fresh, board, viewingAs){
  if (env.BOLD_LOGBOOK_ENABLED !== true || env.BOLD_PREVIEW ||
      ['https://bold-lab-ai.github.io/bold-os/project.html', 'https://os.bold-lab.ai/project.html']
        .indexOf(env.location.origin + env.location.pathname) < 0) return '';
  var reason = '';
  if (viewingAs) reason = 'Exit View as to open Logbook.';
  else if (!fresh) reason = 'Waiting for the current team list.';
  else if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(key) ||
      !ws || board || ws.boardId || ws.cardId !== key || (card.projectId && card.projectId !== key) ||
      card.projectKind === 'pan' || (ws.panInherited || []).length ||
      (card.level && card.level !== 'project') || card.registrationKind === 'past_paper' ||
      (card.proposal && card.proposal.status !== 'approved') ||
      !Array.isArray(ws.venues) || ws.venues.length !== 1 || !ws.venues[0] ||
      ws.venues[0].cardId !== key || ws.venues[0].boardId)
    reason = 'The pilot supports single projects without a venue or inherited team.';
  else if (!ws.agentParticipation) reason = 'Ask a manager to enable the pilot under AI agent access.';
  else if (ws.pausedAt || ws.completedAt || ws.archived || card.archived ||
      card.status === 'conference' || card.outcome === 'accepted' ||
      ['planned', 'ongoing'].indexOf(ws.group) < 0) reason = 'This project is inactive.';
  else if (ws.syncing || ws.again || !card.title || ws.title !== card.title) reason = 'Project details are syncing.';
  else if (!email || (ws.members || []).indexOf(email.toLowerCase()) < 0 ||
      (!projectManagementSource(card, email) && (ws.joined || []).indexOf(email.toLowerCase()) < 0))
    reason = 'Only current team members can open Logbook.';
  if (reason) return '<button class="btn-text" type="button" disabled title="' + reason + '">Open Logbook</button> <span class="detail-muted">' + reason + '</span>';
  var access = projectManagementSource(card, email)
    ? 'Authors and the person who registered the project can manage linked research.'
    : 'Joined members can read linked research.';
  return '<a href="https://logbook.dev.bold-lab.ai/?bold_project=' + encodeURIComponent(key) + '" rel="noopener noreferrer" target="_blank">Open Logbook</a>' +
    ' <span class="detail-muted">' + access + ' Logbook verifies access when you open it.</span>';
}

(function(){
  // The masthead, gate and sidebar are bold.js's; this page fills in one project.
  if (!BOLD.getAuth()) return;

  var el = function(id){ return document.getElementById(id); };
  var esc = BOLD.escapeHtml;

  // Every project is a card (card-model.js): in `projects` until it has a venue, then in
  // that venue's cards (boards/{board}/cards/{id}). This page is the same for both and
  // shows the same head, details grid and abstract as a card's page on the board.
  // #id=<card id> for a project without a venue, #id=<card id>&board=<venue id> otherwise.
  var STAGE_LABELS = {
    register: 'Registered', pitch: 'Pitched', abstract: 'Abstract', paper: 'Paper',
    rebuttal: 'Rebuttal', camera_ready: 'Rebuttal Submitted', conference: 'Accepted'
  };
  var OUTCOME_LABELS = { accepted: 'Accepted', rejected: 'Rejected', withdrawn: 'Withdrawn' };
  var AUTHORS_LOCKED = 'Authors are locked once the abstract is submitted';
  var NOT_EDITOR = 'Only the project\u2019s submitter, authors, PIs and admins can do this';
  var NOT_SUBMITTER = 'Only the project\u2019s submitter, PIs and admins can do this';
  var CACHE_KEY = 'boldProjects:getAllProjects:'; // the Projects page's list cache, see projects.js
  var db = null, me = null, card = null, editing = false, cardUnsub = null;
  var slack = { name: '', url: '' };  // the channel's link in Slack, once looked up
  var venueLabel = '';                // the venue's name, once read (only for a project in a venue)
  var fullWrite = false;   // the viewer is a PI or admin (getMyAccess)
  var pitchTalk = null;    // the pitch being written with Jude (project-pitch-talk.js)
  var keywordField = null, channelField = null;   // project-fields.js
  // Its meeting, slides, notes, members and venues: projectWorkspaces/{project id},
  // kept by the server (projectWorkspace in functions/index.js), followed live. The
  // project id is the card's projectId (a card submitted to another venue from here),
  // or the card's own id.
  // wsSure, commitmentsSure: as the server has them, not only this browser's copy (bold.js keepCopy): before acting on them.
  var wsSure = false, commitmentsSure = false;
  var ws = null, wsLoaded = false, wsUnsub = null, wsBusy = false, wsMsg = '', wsKey = '';
  var commitments = {}, commitmentsLoaded = false, commitmentsError = false, commitmentsUnsub = null;
  var forum = null;   // the Conversations tab's forum (conversations-forum.js), kept across redraws
  // Its presentations, projectWorkspaces/{id}/presentations, newest first.
  // Followed from the first time its tab is opened (needTalks).
  var talks = [], talksUnsub = null, talksFor = '', talksLoaded = false, groupTalks = [];
  // Where each was given (`occasion`): one of the site's events, a venue on the board,
  // or another occasion, named. Group meetings come later, from the meetings rota.
  // Presentations saved before had a `kind` instead; they still show by it.
  // A presentation's type: a talk's (src/_data/collabWeekTypes.js), the same for both.
  var PRES_TYPES = [['research-talk', 'Research talk'], ['pitch', 'Pitch'], ['keynote', 'Keynote']];
  var OLD_KINDS = { group: 'Group meeting', pitch: 'Pitch Day', conference: 'Conference', invited: 'Invited talk', other: 'Other' };
  var events = null;   // the released events, loaded when a presentation is edited
  // Northstars, moonshots and stepping stones (#248): the map (researchMap), for its Part of and Made of; the picker while editing.
  var R = window.BoldResearch, rmap = null, partPicker = null;
  BOLD.onUser(function(u){
    if (!u || rmap || !window.BoldResearchPicker) return;
    BoldResearchPicker.load().then(function(m){ rmap = m; if (card && !editing) render(); })
      .catch(function(err){ console.error('[BOLD Lab] loading the map failed', err); });
  });
  var projectId = (location.hash.match(/[#&]id=([^&]+)/) || [])[1];
  if (projectId) projectId = decodeURIComponent(projectId);
  var boardId = (location.hash.match(/[#&]board=([^&]+)/) || [])[1];
  if (boardId) boardId = decodeURIComponent(boardId);
  window.addEventListener('hashchange', function(){
    var id = (location.hash.match(/[#&]id=([^&]+)/) || [])[1] || '';
    var board = (location.hash.match(/[#&]board=([^&]+)/) || [])[1] || '';
    if (decodeURIComponent(id) !== (projectId || '') || decodeURIComponent(board) !== (boardId || '')) location.reload();
  });
  try { db = firebase.firestore(BOLD.getApp()); } catch (e){}

  // Back to the Projects tab and filters you came from (projects.js keeps them).
  try {
    var back = sessionStorage.getItem('boldProjects:back');
    if (back) el('detailBack').href = 'projects.html' + back;
  } catch (e){}

  // The project and its Slack link are kept in localStorage: shown at once on the
  // next visit, then checked against Firestore (one document read) and redrawn only
  // if something changed. Cleared on sign-out.
  function projectRef(){
    return boardId
      ? db.collection('boards').doc(boardId).collection('cards').doc(projectId)
      : db.collection('projects').doc(projectId);
  }

  var CACHE_PREFIX = 'boldProject:';
  function cacheGet(id){
    try { return JSON.parse(localStorage.getItem(CACHE_PREFIX + id) || 'null'); } catch (e){ return null; }
  }
  // The copy keeps the access it was saved under (BOLD.accessSig); one saved under other access isn't shown.
  function cachePut(){
    if (!card) return;
    try { localStorage.setItem(CACHE_PREFIX + projectId, JSON.stringify({ card: card, slack: slack, venueLabel: venueLabel, s: BOLD.accessSig('projects') })); } catch (e){}
  }
  function cacheDrop(id){
    try { localStorage.removeItem(CACHE_PREFIX + id); } catch (e){}
  }
  function cacheClear(){
    try {
      Object.keys(localStorage).forEach(function(k){ if (k.indexOf(CACHE_PREFIX) === 0) localStorage.removeItem(k); });
    } catch (e){}
  }

  function formatDate(ms){
    return ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  }

  function show(msg){
    el('detailMsg').textContent = msg;
    el('detailMsg').hidden = false;
  }

  function isMe(email){
    return !!(me && me.email && email && me.email.toLowerCase() === String(email).toLowerCase());
  }

  // Whoever registered the project, one of its authors, or a PI/admin can edit it.
  function canEdit(){
    return fullWrite || isMe(card.submittedBy && card.submittedBy.email) ||
      (card.authors || []).some(function(a){ return a && isMe(a.email); });
  }

  // Removing is the submitter's, or a PI's/admin's (what the Firestore rules allow).
  function canRemove(){ return fullWrite || isMe(card.submittedBy && card.submittedBy.email); }

  // PIs and admins edit every project: what the page already asked (bold.js getMyAccess), not asked again here.
  BOLD.onAccess(function(){
    var v = BOLD.isFullWrite();
    if (v !== fullWrite) { fullWrite = v; if (card && !editing) render(); }
  });

  // The channel as plain text, then a link to it in Slack once the function has
  // found it (a private channel, or a failed lookup, stays plain text). The link is
  // looked up once per channel and kept with the cached project.
  var slackPending = '';
  function showSlackLink(){
    var dd = el('slackChannel');
    if (dd && slack.url && slack.name === card.slackChannel) {
      dd.innerHTML = '<a href="' + esc(slack.url) + '" target="_blank" rel="noopener">' + esc(card.slackChannel) + '</a>';
    }
  }
  function linkSlackChannel(){
    if (!el('slackChannel')) return;
    if (slack.url && slack.name === card.slackChannel) return showSlackLink();
    var name = card.slackChannel;
    if (slackPending === name) return;
    slackPending = name;
    try {
      firebase.app().functions('europe-west2').httpsCallable('projectChannel')({ name: name, mode: 'check', fresh: true })
        .then(function(r){
          slackPending = '';
          if (r.data && r.data.url) { slack = { name: name, url: r.data.url }; cachePut(); showSlackLink(); }
        })
        .catch(function(err){ slackPending = ''; console.error('[BOLD Lab] Slack channel lookup failed', err); });
    } catch (e){ slackPending = ''; }
  }

  // As on the board, the author list is fixed once the abstract has been submitted.
  function authorsLocked(){
    return card.status !== 'register' && card.status !== 'pitch';
  }

  // What every empty field shows.
  // A keyword opens the Projects list filtered by it.
  function keywordLink(k){ return '<a href="projects.html#keyword=' + encodeURIComponent(k) + '">' + esc(k) + '</a>'; }

  function missing(){ return '<span class="detail-muted">Not set</span>'; }
  function proposalVerifierRows(plan){
    if (!plan) return '';
    if (plan.mode === 'benchmark') return row('Verifier at proposal', 'This project is building a benchmark. A separate verifier is not required.');
    if (plan.mode === 'open_question') return row('Verifier at proposal', 'This project explores an open question. A verifier is not required.');
    if (plan.mode === 'deferred') return row('Verifier at proposal', 'Define verifier later') +
      row('Reason for deferral', esc(plan.reason)) + row('Expected onboarding', esc(plan.expectedOnboarding));
    if (plan.mode !== 'linked') return '';
    var releases = (plan.releases || []).map(function(release){
      var url = 'problem.html?problem=' + encodeURIComponent(release.problem_id) + '#tab=releases&release=' + encodeURIComponent(release.id);
      return '<a href="' + esc(url) + '">' + esc(release.title) + ' · version ' + esc(String(release.version)) + '</a>';
    });
    return releases.length ? row('Verifier at proposal', releases.join('<br>')) : '';
  }
  // A row; its actions (detail-act: Edit, Set up, Pause, Invite someone, …), wherever in the value they're made,
  // go together, in order, on its right (project.css), as one choice: "Set up or Edit".
  function act(html){ return '<span class="detail-act">' + html + '</span>'; }
  function row(label, valueHtml, ddAttrs){
    var acts = [];
    var value = String(valueHtml).replace(/\s*<span class="detail-act">([\s\S]*?)<\/span>/g, function(m, inner){ acts.push(inner.trim()); return ''; });
    // Several: one choice, "Set up or Edit".
    return '<dt>' + label + '</dt><dd' + (ddAttrs || '') + '>' + (acts.length ? '<div class="detail-val">' + value + '</div>' + act(acts.join('<span class="detail-or">or</span>')) : value) + '</dd>';
  }

  // The rows edited as a single field: label, the card field, how it shows, and its checks.
  var openLink = function(url){ return '<a href="' + esc(url) + '" target="_blank" rel="noopener">Open</a>'; };
  var SIMPLE = {
    title: { label: 'Title', field: 'title', type: 'text', required: true, placeholder: 'The project\u2019s title', view: esc },
    overleaf: { label: 'Overleaf', field: 'overleafLink', type: 'url', required: true, check: function(v){ return overleafLinkIssue(v); },
      placeholder: 'https://www.overleaf.com/project/\u2026 \u2014 must allow edit access, not just view', view: openLink },
    talkDeck: { label: 'Pitch deck', field: 'pitchLink', type: 'url', placeholder: 'https://\u2026', view: openLink },
    arxiv: { label: 'arXiv', field: 'arxivLink', type: 'url', placeholder: 'https://arxiv.org/abs/\u2026', view: openLink },
    compute: { label: 'Compute', field: 'computeEstimate', type: 'text', placeholder: 'e.g. ~2000 A100-hours', view: esc }
  };

  function saveCancelHtml(saveId){
    return '<div class="field-error" id="detailEditError" hidden></div>' +
      '<div class="stage-fields-actions"><button class="btn" type="button" id="' + saveId + '">Save</button><button class="btn" type="button" id="editCancel">Cancel</button></div>';
  }

  // A row with an Edit button; while it's being edited, `editorHtml` (plus Save and Cancel) replaces the value.
  function editableRow(key, label, valueHtml, ddAttrs, editorHtml, saveId){
    return editing === key
      ? row(label, editorHtml + saveCancelHtml(saveId))
      : row(label, valueHtml + editButton(key, label), ddAttrs);
  }

  function simpleRow(key){
    var f = SIMPLE[key], v = card[f.field];
    return editableRow(key, f.label, v ? f.view(v) : missing(), '',
      '<input type="' + f.type + '" id="fieldInput" value="' + esc(v || '') + '" placeholder="' + esc(f.placeholder) + '">', 'fieldSave');
  }

  // Edit (a pencil, bold.js pencilButton): `label`, what it edits, said on hovering.
  function editButton(what, label){
    var off = !canEdit() ? NOT_EDITOR : '';
    if (what === 'title') return ' ' + act(BOLD.titleEditButton(' data-edit="title"', off));
    // A row's action (detail-act): on the right of its row (project.css).
    return ' ' + act(BOLD.pencilButton(' data-edit="' + what + '"', off, label ? 'the ' + String(label).replace(/<[^>]*>/g, '').toLowerCase() : 'the ' + what));
  }

  // Its level, what it's part of and how, and what it's made of (#248, research-map.js); edited together.
  // What it's made of: the projects right under it.
  function madeOf(){
    var down = R.childLevel(R.levelOf(card)), pid = card.projectId || projectId;
    return down && rmap ? (rmap.items || []).filter(function(i){ return (i.parents || []).indexOf(pid) >= 0 && i.level === down; }) : [];
  }
  function researchRows(all){
    var level = R.levelOf(card), pid = card.projectId || projectId, html = '';
    var partOf = level === 'northstar' ? '<a href="boldiquette.html#our-goals-for-bold">BOLD\u2019s goals</a>'
      : !rmap ? '<span class="detail-muted">Loading\u2026</span>'
      : (BoldResearchPicker.linksHtml(rmap, card) || '<span class="detail-muted">Not linked yet: say what it\u2019s part of</span>');
    var editor = '<label class="detail-hint" for="partLevel">It\u2019s a</label> <select id="partLevel">' + R.LEVELS.map(function(l){
        return '<option value="' + l + '"' + (l === level ? ' selected' : '') + '>' + R.NAMES[l] + '</option>'; }).join('') + '</select>' +
      '<div id="partPicker" class="part-picker"></div>' +
      '<label class="detail-hint" for="partConnection">How it connects</label><textarea id="partConnection" maxlength="2000" rows="3">' + esc(card.connection || '') + '</textarea>';
    // Named by what's above it: a stepping stone's Moonshot, a moonshot's Northstar(s).
    // A stepping stone linked only to problems in the Problem Bank: what it explores.
    var up = R.parentLevel(level), nParents = (card.parents || []).length;
    var partLabel = !up ? 'Part of' : !nParents && (card.problems || []).length ? 'Explores' : (nParents > 1 ? R.PLURAL : R.NAMES)[up];
    html += editableRow('part', partLabel, partOf, '', editor, 'partSave');
    if (editing !== 'part' && card.connection && level !== 'northstar') html += row('How it connects', esc(card.connection));
    var down = R.childLevel(level);
    if (down && rmap) {
      var kids = madeOf(), shownKids = all ? kids : kids.slice(0, MADE_OF);
      html += row('Made of', (kids.length ? shownKids.map(function(i){ return '<a href="' + esc(BoldResearchPicker.href(i)) + '">' + esc(i.title) + '</a>'; }).join(', ') + moreText(kids.length - shownKids.length) : '<span class="detail-muted">No ' + R.PLURAL[down].toLowerCase() + ' yet</span>') +
        act('<a class="btn-text detail-inline-edit" href="projects-register.html#level=' + down + '&part=' + encodeURIComponent(pid) + '">+ ' + R.NAMES[down] + '</a>'));
    }
    return html;
  }
  function wirePart(){
    var draw = function(){
      // Another level is part of another level: its choices start empty.
      var level = el('partLevel').value;
      if (!rmap) { el('partPicker').innerHTML = '<p class="detail-muted">Loading\u2026</p>'; return; }
      partPicker = BoldResearchPicker.mount(el('partPicker'), rmap, level, level === R.levelOf(card) ? card : {}, card.projectId || projectId);
      el('partConnection').hidden = level === 'northstar';
    };
    el('partLevel').addEventListener('change', draw);
    draw();
    el('partSave').addEventListener('click', function(){
      var fail = failer();
      if (!partPicker) return fail('Wait for them to load.');
      var links = R.normalizeLinks(Object.assign({ level: el('partLevel').value, connection: el('partConnection').value }, partPicker.read()));
      var issue = R.linkIssue(links);
      if (issue) return fail(issue);
      saveField(el('partSave'), { level: links.level, parents: links.parents, problems: links.problems, connection: links.connection }, fail);
      if (window.BoldResearchPicker) BoldResearchPicker.load(true).then(function(m){ rmap = m; if (!editing) render(); });
    });
  }

  // The page's tabs, chosen by &tab= in the address (Overview when there's none).
  // Conversations: Conversations' own forum (conversations-forum.js), only those about this project.
  var TABS = [['overview', 'Overview'], ['conversations', 'Conversations']];
  var library = null;
  if (window.BOLD_LIBRARY_ENABLED === true) TABS.push(['workspace','Workspace']);
  function canOpenLibrary(){
    return me && ws && (ws.members || []).indexOf(me.email.toLowerCase()) >= 0;
  }
  // Overview's right bar (2026-12-18; Team, Meetings and Papers were tabs): every field of each section, set or not, a
  // line each. What can be long (people, presentations, what it's made of) is cut short, with Show all, in the bar.
  // Each is edited where it is.
  var SECTIONS = [
    { key: 'details', label: 'Details', html: function(all){ return factsHtml(all); },
      more: function(){ return madeOf().length > MADE_OF; } },
    // The pitch deck is the card's own (the board uses it).
    { key: 'presentations', label: 'Meetings',
      html: function(all){ return '<dl class="detail-grid">' + workspaceRows() + simpleRow('talkDeck') + '</dl>' + presentationsHtml(all); },
      more: function(){ return talks.length + groupTalks.length > 0; } },
    { key: 'team', label: 'Team', html: function(all){ return teamHtml(all); },
      more: function(){ return commitmentsLoaded ? team().some(function(p){ return p.email; }) : false; } },
    { key: 'paper', label: 'Papers',
      html: function(){ return '<dl class="detail-grid">' + row('Venues', venuesHtml()) + simpleRow('overleaf') + simpleRow('arxiv') + '</dl>'; } },
    // What paid for it, ticked; the text they make is at the end of the pitch (acksHtml).
    { key: 'acknowledgments', label: 'Acknowledgments', html: function(){ return ackPicksHtml(); } }
  ];
  var MADE_OF = 5, NAMES_SHOWN = 3, TALKS_SHOWN = 2;   // how many the bar shows before Show all
  var expanded = {};   // the sections shown whole, by key
  // And Board, on a project with a board (pages/project-work.js).
  function hasBoard(){ return !!(ws && ws.work && ws.work.on); }
  // Named Board; its hash stays #…&tab=work (links keep working), and &tab=board works too.
  function tabs(){ return hasBoard() ? TABS.concat([['work', 'Board']]) : TABS; }
  var tab = (location.hash.match(/[#&]tab=([^&]+)/) || [])[1];
  if (tab === 'board') tab = 'work';
  // &tab=team, presentations, paper, details or acknowledgments (its text): Overview, at that section, shown whole.
  var sectionWanted = SECTIONS.some(function(s){ return s.key === tab; }) ? tab : '', sectionShown = false;
  if (sectionWanted) expanded[sectionWanted] = true;
  // Work is kept until the workspace has loaded and shows whether there's a board.
  if (tab !== 'work' && !TABS.some(function(t){ return t[0] === tab; })) tab = 'overview';
  // &join=1, the link in a project's #all-active-projects announcement: join it
  // once it's loaded, on the Overview tab (maybeJoin).
  var joinRequested = /[#&]join=1(&|$)/.test(location.hash);
  var workWanted = false;   // #…&tab=work before the workspace said whether it has a board
  // &pres=<id>: one presentation (from an event's Projects tab), scrolled to and marked once it's drawn.
  var presWanted = (location.hash.match(/[#&]pres=([^&]+)/) || [])[1] || '', presScrolled = false;
  if (presWanted) expanded.presentations = true;
  if (joinRequested) tab = 'overview';

  function setTab(name, focus){
    if (name === tab) return;
    var hash = location.hash.replace(/&(tab|card|item|entry|post|msg)=[^&]*/g, '') + (name === 'overview' ? '' : '&tab=' + name);
    try { history.replaceState(null, '', location.pathname + location.search + hash); } catch (e){}
    BOLD.switchTab('.tabs', el('projectBody'), function(){ tab = name; editing = false; render(); });
    if (focus) document.querySelector('.tab.active').focus();
  }
  // A section of the right bar shown whole, or short again, where it is.
  function toggleSection(key){
    expanded[key] = !expanded[key];
    render();
    var b = document.querySelector('[data-more="' + key + '"]');
    if (b) b.focus({ preventScroll: true });
  }

  // Its one-liner, above the pitch: what you'd say of it, should it be in the news. Written by whoever edits the
  // project, alone or talking it through with Jude (project-one-liner-talk.js). Until it has one, Jude's proposal
  // shows, as a message of hers (bold.css .ha-*), greyed, for an editor to accept, change or replace (functions/index.js proposedOneLiner).
  // Written: a quote, its marks around it (the opening one is project.css's).
  function lineHtml(v){ return '<p class="pj-line">' + BoldMarkdown.inline(v.trim()) + '<span class="pj-line-close" aria-hidden="true">\u201D</span></p>'; }
  function oneLinerHtml(){
    var off = canEdit() ? '' : NOT_EDITOR, v = card.oneLiner, body, why = sofyaOff();
    var button = function(attrs, label, no){ return '<button class="btn-text" type="button"' + attrs + (no ? ' disabled title="' + esc(no) + '"' : '') + '>' + label + '</button>'; };
    if (editing === 'oneLiner') {
      body = '<div id="oneLinerTalk"></div>';   // project-one-liner-talk.js
    } else {
      var sofya = esc(BOLD.agents.name('sofya')), prop = v ? null : oneLinerProposal();
      body = v ? lineHtml(v)
        : prop && prop.text ? '<div class="ha-msg ha-bold pj-line-proposed"><p class="ha-who">' + sofya + ' proposes</p><div class="ha-text"><p>' + BoldMarkdown.inline(prop.text) + '</p></div></div><p class="pj-line-ask">' +
            button(' data-line="accept"', 'Accept', off) + button(' data-line="chat"', 'Chat about it', off || why) + button(' data-edit="oneLiner"', 'Write it yourself', off) + '</p><div class="field-error" id="oneLinerError" hidden></div>'
        : '<p class="pj-line-ask"><span class="detail-muted">' + (prop && prop.busy ? sofya + ' is writing a proposal\u2026' : 'None yet') + '</span>' +
            (prop && prop.busy ? '' : button(' data-line="chat"', 'Ask ' + sofya + ' for one', off || why)) + button(' data-edit="oneLiner"', 'Write it yourself', off) + '</p>';
    }
    return '<section class="pj-pitch-piece pj-one-liner' + (v && editing !== 'oneLiner' ? ' is-quote' : '') + '" aria-label="One-liner"><h3 class="pj-pitch-h">' + (v && editing !== 'oneLiner' ? editButton('oneLiner', 'one-liner') + '\u200B' : '') + '<span class="pj-line-name">One-liner</span></h3><div class="pj-pitch-text">' + body + '</div></section>';
  }
  // Why Jude can't propose one, or ''.
  function sofyaOff(){
    return !BOLD.can('projects', 'edit') ? BOLD.cannotReason('projects', 'edit') : card.abstractText || BoldPitch.has(card.pitch) ? '' : 'Write the pitch first: it starts from that';
  }
  // Jude's proposal for this project as it's written now: { text } or { busy }; null when there's none to ask for or it failed.
  var proposal = { of: '' };
  function oneLinerProposal(){
    var text = BoldPitch.has(card.pitch) ? BoldPitch.text(card.pitch) : card.abstractText || '';
    if (!wsKey || card.projectKind === 'pan' || !text.trim()) return null;
    var of = JSON.stringify([wsKey, card.title, text]);
    if (proposal.of !== of) {
      var mine = proposal = { of: of, busy: true, text: '' };
      firebase.app().functions('europe-west2').httpsCallable('projectInterview', { timeout: 130000 })({ propose: true, project: { id: wsKey } }).then(function(r){ mine.text = r.data.oneLiner || ''; })
        .catch(function(err){ console.warn('[BOLD Lab] no one-liner proposed', err); })
        .then(function(){ mine.busy = false; if (mine === proposal && card && !editing && tab === 'overview') render(); });
    }
    return proposal;
  }
  function acceptOneLiner(btn){
    var err = el('oneLinerError');
    saveField(btn, { oneLiner: BoldPitch.oneLiner(proposal.text) }, function(msg){ err.textContent = msg; err.hidden = false; });
  }
  var oneLinerWith = false;   // opened to talk with Jude, not to write it alone
  function mountOneLiner(){
    var talk = BoldOneLinerTalk.create({ title: card.title || '', abstract: BoldPitch.has(card.pitch) ? BoldPitch.text(card.pitch) : card.abstractText || '', value: card.oneLiner || '', proposal: card.oneLiner ? '' : proposal.text || '',
      talk: oneLinerWith, why: sofyaOff(), actionsHtml: saveCancelHtml('oneLinerSave'),
      save: function(){ saveField(el('oneLinerSave'), { oneLiner: BoldPitch.oneLiner(el('oneLinerText').value) }, failer()); },
      cancel: function(){ editing = false; render(); } });
    oneLinerWith = false;
    el('oneLinerTalk').appendChild(talk.el);
    talk.focus();
  }

  // What it is: a stepping stone's pitch (project-pitch.js), each piece under its heading and edited on its own;
  // anything else, or a stepping stone from before the pitch, its abstract. A venue card's abstract is its
  // paper's, so it shows under the pitch and the pitch doesn't replace it.
  function pitched(){ return R.levelOf(card) === 'project' && card.projectKind !== 'pan'; }
  function abstractHtml(label){
    if (editing === 'abstract') return '<div class="detail-abstract">' + abstractTextFieldHtml(card.abstractText, '') +
      '<div class="field-error" id="detailEditError" hidden></div>' +
      '<div class="stage-fields-actions"><button class="btn" type="button" id="abstractSave">Save</button><button class="btn" type="button" id="editCancel">Cancel</button></div></div>';
    return '<div class="detail-abstract"><div class="detail-abstract-label">' + label + editButton('abstract', label) + '</div>' +
      (card.abstractText ? '<div class="abstract-render">' + renderAbstractHtml(card.abstractText) + '</div>' : missing()) + '</div>';
  }
  function pitchHtml(){
    if (!pitched()) return abstractHtml('Abstract');
    var P = BoldPitch, has = P.has(card.pitch), pitch = P.normalize(card.pitch);
    // From before the pitch: its abstract, and writing it as one, talked through with Jude (project-pitch-talk.js).
    if (!has && editing === 'pitch') return '<h3 class="pj-pitch-h">Write the pitch</h3><div class="pj-split" id="pitchTalk"></div>';
    if (!has) {
      var off = canEdit() ? '' : NOT_EDITOR;
      var ask = '<button class="btn-text" type="button" data-edit="pitch"' + (off ? ' disabled title="' + esc(off) + '"' : '') + '>' +
        (card.abstractText ? 'Write it as a pitch' : 'Write the pitch') + '</button><span class="detail-muted">, in the five parts of the BOLDiquette\u2019s <a href="boldiquette.html#research-project-lifecycle">Write the pitch</a>.</span>';
      return card.abstractText ? abstractHtml('Abstract') + '<p class="pj-split-ask">' + ask + '</p>'
        : '<p class="pj-split-ask is-alone"><span class="detail-muted">No pitch yet.</span> ' + ask + '</p>';
    }
    // Each part's title beside its text, as a note in the margin (project.css .pj-pitch-piece).
    function part(label, key, body){
      return '<section class="pj-pitch-piece"><h3 class="pj-pitch-h">' + (editing === key ? '' : editButton(key, label)) + esc(label) + '</h3>' +
        '<div class="pj-pitch-text">' + body + '</div></section>';
    }
    var none = '<span class="detail-muted">Not written yet</span>';
    var html = P.PIECES.map(function(x){
      var key = 'pitch:' + x.key, v = pitch[x.key];
      return part(x.label, key, editing === key ? '<div id="pitchBoxes">' + BoldPitchField.pieceHtml(x.key, v, false) + '</div>' + saveCancelHtml('pitchSave') : v ? '<div class="md-desc pitch-md">' + BoldMarkdown.render(v, { breaks: true }) + '</div>' : none);
    }).join('');
    if (boardId) html += part('Paper abstract', 'abstract', editing === 'abstract' ? abstractHtml() : card.abstractText ? '<div class="abstract-render">' + renderAbstractHtml(card.abstractText) + '</div>' : none);
    return html;
  }
  function savePitch(){
    var fail = failer(), merged = BoldPitch.normalize(Object.assign({}, card.pitch || {}, BoldPitchField.read(el('pitchBoxes'))));
    var issue = BoldPitch.issue(merged, true);
    if (issue) return fail(issue);
    var patch = { pitch: merged };
    // Its abstract is the pitch joined; at a venue, the abstract is the paper's and stays.
    if (!boardId) patch.abstractText = BoldPitch.text(merged);
    saveField(el('pitchSave'), patch, fail).then(function(ok){ if (ok && pitchTalk) { pitchTalk.done(); pitchTalk = null; } });
  }
  // The conversation the pitch is written in, kept across redraws.
  function mountPitchTalk(){
    if (!pitchTalk) pitchTalk = BoldPitchTalk.create({ id: wsKey || card.projectId || projectId, title: card.title || '', abstract: card.abstractText || '',
      oldHtml: card.abstractText ? renderAbstractHtml(card.abstractText) : '', actionsHtml: saveCancelHtml('pitchSave'),
      save: savePitch, cancel: function(){ editing = false; render(); } });
    el('pitchTalk').appendChild(pitchTalk.el);
    pitchTalk.focus();
  }

  // Its other facts: what it's part of, its channel, repository and compute, and who registered it.
  function factsHtml(all){
    var facts = '<dl class="detail-grid">' + researchRows(all);
    // Its open problem (#41), unless Part of already names it.
    if (card.openProblemId && (card.problems || []).indexOf(card.openProblemId) < 0) facts += '<dt>Open problem</dt><dd><a href="problem.html?problem=' + encodeURIComponent(card.openProblemId) + '">View in Problem Bank</a></dd>';
    facts += proposalVerifierRows(card.verificationPlan);
    facts += channelRows() + repoRow();
    var logbook = projectLogbookControl(window, card, ws, wsKey, me && me.email, wsSure, boardId, BOLD.viewAs());
    if (logbook) facts += row('Research', logbook);
    if (window.BOLD_REPRODUCTIONS_ENABLED === true && !window.BOLD_PREVIEW)
      facts += row('Reproductions', '<a href="https://logbook.dev.bold-lab.ai/#reproductions" target="_blank" rel="noopener noreferrer">Search the lab catalogue</a>');
    if (ws && wsSure && !hasBoard() && !boardId && ws.cardId === wsKey && window.ProjectWork && ProjectWork.policyFields){
      var policy = ProjectWork.policyFields(ws.agentParticipation, canEdit() && !BOLD.viewAs());
      if (policy) facts += row('Logbook', '<details id="projectAgentAccess"><summary>AI agent access</summary>' + policy +
        '<p role="status" hidden></p></details>');
    }
    facts += simpleRow('compute');
    facts += row('Submitted by', card.submittedBy && card.submittedBy.name
      ? esc(card.submittedBy.name) + (card.submittedBy.email ? ' <span class="detail-muted">(' + esc(card.submittedBy.email) + ')</span>' : '')
      : missing());
    facts += row('Registered', card.createdAt ? formatDate(card.createdAt) + (card.byAgent ? '<br>' + BOLD.agents.markHtml(card) : '') + (card.agentEdit && BOLD.agents.editHtml(card, card.updatedAt) ? '<br>' + BOLD.agents.editHtml(card, card.updatedAt) : '') : missing());
    return facts + '</dl>';
  }

  // What each tab shows; a field that isn't filled in says so.
  var PANELS = {
    workspace: function(){
      return '<div id="libraryMount">' + (!wsLoaded || canOpenLibrary() ? 'Loading…' : 'Only project members can open this workspace.') + '</div>';
    },
    // What the project is, and beside it the right bar. Proposed, it has no meetings or papers yet.
    overview: function(){
      // The pitch talked through takes the column, with what it needs beside it in place of the bar.
      if (editing === 'pitch' && pitched() && !BoldPitch.has(card.pitch)) return '<div class="pj-overview is-wide"><div class="pj-main">' + pitchHtml() + '</div></div>';
      var proposed = card.proposal && card.proposal.status !== 'approved';
      var head = function(s, btn){ return '<div class="pj-sec-head"><h3 class="pj-sec-h" id="pj-' + s.key + '-h">' + s.label + '</h3>' + btn + '</div>'; };
      var open = function(s, cls){ return '<section class="pj-sec ' + cls + '" id="pj-' + s.key + '" aria-labelledby="pj-' + s.key + '-h">'; };
      var bar = SECTIONS.filter(function(s){ return !proposed || s.key === 'team' || s.key === 'details'; }).map(function(s){
        var all = !!expanded[s.key], body = s.html(all);
        return open(s, 'side-box' + (all ? ' is-all' : '')) + head(s, s.more && s.more() ? '<button type="button" class="btn-text" data-more="' + s.key + '" aria-expanded="' + all + '" aria-label="' + (all ? 'Show less of ' : 'Show all of ') + s.label + '">' + (all ? 'Show less' : 'Show all') + '</button>' : '') + body + '</section>';
      }).join('');
      return '<div class="pj-overview side-cols"><div class="pj-main">' + oneLinerHtml() + pitchHtml() + (proposed ? '' : acksHtml()) + '</div><aside class="pj-side side-col" aria-label="About the project">' + bar + '</aside></div>';
    },
    // Its work board: the board keeps its own drawing (project-work.js), put back in here on each render.
    work: function(){ return '<div id="workMount"></div>'; },
    // Its conversations: the forum keeps its own drawing, put back in here on each render.
    conversations: function(){ return wsKey ? '<div id="talkMount"></div>' : '<p class="detail-muted">Loading\u2026</p>'; }
  };

  // + Board, after the tabs: adds the project's work board (optional, for any project), then opens it.
  function addBoardTabHtml(){
    if (!wsLoaded || hasBoard()) return '';
    var off = !canEdit() ? NOT_EDITOR : wsBusy ? 'Loading\u2026' : '';
    return '<button class="tab-add" type="button" id="workAdd" title="' + esc(off || 'One place for its to-dos, issues and pull requests, and who\u2019s on each') + '"' + (off ? ' disabled' : '') + '>+ Board</button>';
  }
  function addWorkBoard(){
    if (wsBusy) return;
    wsBusy = true; render();
    callWorkspace({ action: 'work', work: { on: true } }).then(function(){
      wsBusy = false; setTab('work');
    }).catch(function(err){
      console.error('[BOLD Lab] adding the work board failed', err);
      wsBusy = false; wsMsg = esc((err && err.message) || 'That didn\u2019t work \u2014 try again.'); render();
    });
  }

  // Its meeting's time is in the reader's timezone (their Slack profile's), once it's known.
  BOLD.onTimeZone(function(){ if (card && !editing) render(); });
  function render(){
    if (tab === 'work' && wsLoaded && !hasBoard()) tab = 'overview';
    if (tab === 'work' && !wsLoaded) tab = 'overview', workWanted = true;
    if (workWanted && wsLoaded) { workWanted = false; if (hasBoard()) tab = 'work'; }
    // The title, edited in place (Edit beside it).
    var title = (editing === 'title'
      ? '<div class="detail-title-edit"><input type="text" id="fieldInput" maxlength="300" value="' + esc(card.title || '') + '" aria-label="Title">' + saveCancelHtml('fieldSave') + '</div>'
      : '<h2>' + esc(card.title) + editButton('title') + '</h2>');
    // Its keywords, as pills under the title (each opens the Projects list filtered by it).
    title += '<div class="detail-keywords">' + (editing === 'keywords'
      ? '<div id="keywordEntry">' + keywordEntryHtml() + '</div>' + saveCancelHtml('keywordsSave')
      : (card.keywords || []).map(function(k){ return '<a class="kw-pill" href="projects.html#keyword=' + encodeURIComponent(k) + '">' + esc(k) + '</a>'; }).join('') +
        (card.keywords && card.keywords.length ? '' : '<span class="detail-muted">No keywords</span>') +
        (card.keywords && card.keywords.length ? BOLD.pencilButton(' data-edit="keywords"', canEdit() ? '' : NOT_EDITOR, 'the keywords') :
        '<button class="btn-text detail-inline-edit" type="button" data-edit="keywords"' + (canEdit() ? '' : ' disabled title="' + NOT_EDITOR + '"') + '>Add keywords') + '</button>') + '</div>';
    // Above the title, a line of badges: its level first, then the rest, its actions at the right.
    var level = R.levelOf(card);
    var html = '<div class="detail-head"><div class="detail-badges is-top"><span class="level-badge lv-' + level + '">' + R.NAMES[level] + '</span>';
    // A pan-project says so, a badge that opens its kind's editor (pan-projects.js); an ordinary project is made one from Manage.
    html += '<span id="panProjectControls" class="detail-kind"></span>';
    // Its stage, only at a venue (where the Internal Review Board moves it), named with the venue and
    // linking to its card there; without one it would say Registered for ever.
    if (boardId && STAGE_LABELS[card.status]) html += '<a class="badge badge-stage" href="audit-board.html#board=' + encodeURIComponent(boardId) + '&card=' + encodeURIComponent(projectId) + '">' +
      esc(venueLabel || boardId) + ' \u00b7 ' + STAGE_LABELS[card.status] + '</a>';
    if (OUTCOME_LABELS[card.outcome] && !(card.outcome === 'accepted' && card.status === 'conference')) {
      html += '<span class="badge">' + OUTCOME_LABELS[card.outcome] + '</span>';
    }
    // Proposed (#226): nothing else until a PI or admin decides; the decision, or sending it again, below.
    var pending = card.proposal && card.proposal.status !== 'approved';
    if (pending) {
      html += '<span class="badge">' + (card.proposal.status === 'declined' ? 'Declined' : 'Proposed') + '</span>';
      html += '</div>' + title + '<div class="detail-actions">' + proposalActionsHtml();
      html += '<button class="btn-box danger" type="button" id="removeProject"' + (canRemove() ? '' : ' disabled title="' + NOT_SUBMITTER + '"') + '>Remove project</button>';
      html += '</div></div>' + proposalStatusHtml();
      html += '<div class="tab-panel" id="projectPanel">' + PANELS.overview() + '<div class="proposal-talk" id="proposalTalk"></div></div>';
      el('projectBody').innerHTML = html; el('projectBody').hidden = false; el('detailMsg').hidden = true;
      document.title = card.title + ' | BOLD Lab';
      wireAbstract(); wireProposal(); mountProposalTalk();
      el('removeProject').addEventListener('click', removeProject);
      return;
    }
    // Its health (project-health.js): its meeting, slides, notes and repository, BOLD.OS's counting twice.
    if (ws && window.BoldHealth) html += BoldHealth.html(BoldHealth.of(ws));
    if (ws && ws.completedAt) html += '<span class="badge">Completed</span>';
    // Its actions, at the right of the badges' line: Join, and the rarer ones (Leave among them) in Manage (manageHtml).
    html += '<span class="detail-actions is-inline">' + joinButton() + followButton() + manageHtml() + '</span>';
    html += '</div>' + title + '</div>';
    // What Join, Leave, a role's change and the rest said.
    if (wsMsg) html += '<p class="detail-hint">' + wsMsg + '</p>';
    html += setupPanelHtml();
    html += '<div class="tabs" role="tablist" aria-label="Project">' + tabs().map(function(t){
      var on = t[0] === tab;
      return '<button class="tab' + (on ? ' active' : '') + '" type="button" role="tab" data-tab="' + t[0] + '" aria-selected="' + on + '"' +
        (on ? '' : ' tabindex="-1"') + ' aria-controls="projectPanel">' + t[1] + '</button>';
    }).join('') + addBoardTabHtml() + '</div>';
    html += '<div class="tab-panel" id="projectPanel" role="tabpanel">' + PANELS[tab]() + '</div>';

    el('projectBody').innerHTML = html;
    el('projectBody').hidden = false;
    if (library && (!canOpenLibrary() || library.pid !== wsKey || library.email !== me.email)){
      library.destroy();
      library = null;
    }
    if (tab === 'workspace' && canOpenLibrary()){
      if (!library) library = BoldProjectWorkspace.create(wsKey, me.email);
      else if (library.away) library.resume();
      library.away = false;
      el('libraryMount').replaceChildren(library.root);
      library.address();
    } else if (library) library.away = true;
    // Off the board, its back link is the page's own again (a card's says back to the project: project-work.js).
    if (tab !== 'work' && window.ProjectWork && ProjectWork.stop) ProjectWork.stop();
    if (tab === 'work') {
      ProjectWork.start({ db: db, pid: wsKey, me: function(){ return me; }, ws: function(){ return ws; }, fullWrite: function(){ return fullWrite; },
        canEdit: canEdit, members: memberEmails, callWorkspace: callWorkspace });
      ProjectWork.attach(el('workMount'));
    }
    if (tab === 'conversations' && wsKey && window.BoldConversations) {
      // One forum per project, kept across redraws (what's being typed in it stays).
      if (!forum || forum.pid !== wsKey) forum = { pid: wsKey, f: BoldConversations.create({ note: 'Conversations about this project.', project: { id: wsKey, title: function(){ return card.title || ''; } } }) };
      el('talkMount').appendChild(forum.f.el);
    } else if (forum) forum.f.away();
    if (el('workAdd')) el('workAdd').addEventListener('click', addWorkBoard);
    var panel = el('projectAgentAccess');
    if (panel) ProjectWork.wirePolicy(panel.querySelector('fieldset'), callWorkspace, function(){
      wsMsg = 'Agent access saved.'; render();
    }, function(message){
      var status = panel.querySelector('[role="status"]');
      status.textContent = message; status.hidden = false;
    });
    el('detailMsg').hidden = true;
    document.title = card.title + ' | BOLD Lab';
    linkSlackChannel();
    if (window.BoldPanProjects) BoldPanProjects.mountProject(el('panProjectControls'), wsKey || projectId, el('panLinkedControls'), { badge: true, kind: card.projectKind === 'pan' ? 'pan' : 'normal', canEdit: canEdit() });
    wireAbstract();
    wireManage();
    if (el('panKindItem')) el('panKindItem').addEventListener('click', function(){
      var at = el('panProjectControls');
      if (at && at.panEdit) at.panEdit();
    });
    if (tab === 'overview' && sectionWanted && !sectionShown && !presWanted && wsLoaded) {
      sectionShown = true;
      (sectionWanted === 'acknowledgments' && el('projectAcks') || el('pj-' + sectionWanted)).scrollIntoView({ block: 'nearest' });
    }
    el('removeProject').addEventListener('click', removeProject);
    el('completeProject').addEventListener('click', completeProject);
    if (el('startProject')) el('startProject').addEventListener('click', startProject);
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function(t, i, all){
      t.addEventListener('click', function(){ setTab(t.getAttribute('data-tab')); });
      t.addEventListener('keydown', function(e){
        var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        setTab(all[(i + d + all.length) % all.length].getAttribute('data-tab'), true);
      });
    });
  }

  // A proposed project's panel (#226): its budget and where it stands; Approve and Decline for a PI or admin
  // other than whoever proposed it, greyed with the reason for everyone else; after a decline, its proposer
  // sends it again (its budget changed if need be).
  // A proposed project (#226; its conversation since 2026-11-06): one line of where it is, the decision as
  // buttons in the header (PIs and admins: Approve, Decline; its proposer, declined: Send it again), and below,
  // its conversation (functions/index.js proposalThread), where it's discussed and each decision is written.
  // What it asks for (functions/index.js proposalHours): more than the standard allowance, its GPU hours; one from
  // before the tickbox asks for more if it gives hours.
  function asksForMore(p){ return !!p && (p.more !== undefined ? p.more === true : Number(p.gpuHours) > 0); }
  function proposalHours(p){ return asksForMore(p) && Number(p.gpuHours) > 0 ? Number(p.gpuHours).toLocaleString('en-GB') + ' GPU hours' : 'the standard compute allowance'; }
  function proposalStatusHtml(){
    var p = card.proposal, hours = proposalHours(p);
    var who = esc((card.submittedBy && (card.submittedBy.name || card.submittedBy.email)) || 'Someone');
    var due = p.dueAt ? ' Approved by itself on ' + esc(new Date(p.dueAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })) + ' if nobody decides first.' : '';
    return '<p class="proposal-status">' + (p.status === 'declined'
      ? '<strong>Declined</strong> by ' + esc(p.decidedByName || p.decidedBy || 'a PI or admin') + '. It asked for ' + hours + '.'
      : '<strong>Proposed</strong> by ' + who + ' \u00b7 <strong>' + hours + '</strong> \u00b7 waiting for a PI or admin.' + due + ' Once approved, its channel, meeting, slides, notes and repository are made.') +
      '</p><p class="field-error" id="propError" hidden></p>';
  }
  function proposalActionsHtml(){
    var p = card.proposal;
    var mine = !!me && String((card.submittedBy || {}).email || '').toLowerCase() === String(me.email || '').toLowerCase();
    if (p.status === 'declined') {
      return mine ? '<label class="proposal-hours"><input type="checkbox" id="propMore"' + (asksForMore(p) ? ' checked' : '') + '> More than the standard allowance:</label>' +
        '<label class="proposal-hours">GPU hours <input type="number" id="propHours" min="1" step="1" value="' + esc(String(p.gpuHours || '')) + '"></label>' +
        '<button type="button" class="btn-box is-primary" id="propResubmit">Send it again</button>' : '';
    }
    var why = !fullWrite ? 'Only PIs and admins decide a proposed project' : mine ? 'Another PI or admin decides your own proposal' : '';
    var off = why ? ' disabled title="' + esc(why) + '"' : '';
    return '<button type="button" class="btn-box is-primary" id="propApprove"' + off + '>Approve</button>' +
      '<button type="button" class="btn-box" id="propDecline"' + off + '>Decline</button>';
  }
  // Its conversation, the forum's own (conversations-forum.js), that one thread alone.
  var proposalTalk = null;
  function mountProposalTalk(){
    var at = el('proposalTalk');
    if (!at || !window.BoldConversations) return;
    if (proposalTalk && proposalTalk.f) { at.appendChild(proposalTalk.f.el); return; }
    if (proposalTalk) return;   // asked for already
    proposalTalk = { f: null };
    firebase.app().functions('europe-west2').httpsCallable('projectProposal')({ id: projectId, action: 'thread' }).then(function(r){
      var pid = card.projectId || projectId;
      proposalTalk.f = BoldConversations.create({ note: 'Its conversation: say what you think of it here.', thread: r.data.id, project: { id: pid, title: function(){ return card.title || ''; } } });
      var at2 = el('proposalTalk'); if (at2) at2.appendChild(proposalTalk.f.el);
    }, function(err){ console.error('[BOLD Lab] loading the proposal’s conversation failed', err); proposalTalk = null; });
  }
  function wireProposal(){
    var call = function(args, btn){
      btn.disabled = true; btn.textContent = btn.id === 'propApprove' ? 'Approving\u2026' : btn.id === 'propDecline' ? 'Declining\u2026' : 'Sending\u2026';
      firebase.app().functions('europe-west2').httpsCallable('projectProposal')(Object.assign({ id: projectId }, args)).then(function(){ location.reload(); }, function(err){
        console.error('[BOLD Lab] deciding the proposal failed', err);
        render();
        var e = el('propError'); if (e) { e.textContent = (err && err.message) || 'Couldn\u2019t do that \u2014 try again.'; e.hidden = false; }
      });
    };
    var note = function(){ return ''; };   // a reason: in its conversation
    if (el('propApprove')) el('propApprove').addEventListener('click', function(){
      BOLD.confirmAlways({ title: 'Approve \u201c' + card.title + '\u201d?', go: 'Approve', effects: ['Approve it, with ' + proposalHours(card.proposal),
        'Make its Slack channel, meeting, slides, notes and repository, as its proposer asked', 'Tell them, on BOLD.OS, and write it in its conversation'] }).then(function(ok){ if (ok) call({ accept: true, note: note() }, el('propApprove')); });
    });
    if (el('propDecline')) el('propDecline').addEventListener('click', function(){
      BOLD.confirmAlways({ title: 'Decline \u201c' + card.title + '\u201d?', go: 'Decline', effects: ['Tell its proposer, on BOLD.OS, and write it in its conversation'] }).then(function(ok){ if (ok) call({ accept: false, note: note() }, el('propDecline')); });
    });
    if (el('propResubmit')) el('propResubmit').addEventListener('click', function(){
      var more = el('propMore').checked;
      BOLD.confirmAlways({ title: 'Send \u201c' + card.title + '\u201d again?', go: 'Send', effects: [more ? 'Send it to the PIs and admins, asking for ' + (el('propHours').value || '?') + ' GPU hours' : 'Send it again, with the standard compute allowance'] })
        .then(function(ok){ if (ok) call(more ? { action: 'resubmit', more: true, gpuHours: el('propHours').value } : { action: 'resubmit', more: false }, el('propResubmit')); });
    });
  }

  // Left out when it was registered (projectWorkspace's `skipped`), until it's done.
  function skipped(key){
    return ws && (ws.skipped || []).indexOf(key) >= 0 ? ' <span class="detail-muted">\u00b7 not set up at registration</span>' : '';
  }
  function wsButton(action, label){
    return act('<button class="btn-text detail-inline-edit" type="button" data-ws="' + action + '"' + (wsBusy || !wsLoaded ? ' disabled' : '') + '>' + label + '</button>');
  }

  // Editing the slides', notes' or whiteboard's link: yours, or (empty) the one BOLD.OS makes.
  var LINKS = { deck: { own: 'ownDeckUrl', made: 'deckUrl', what: 'slides', eg: 'Google Slides, Overleaf, Notion\u2026' },
    notes: { own: 'ownNotesUrl', made: 'notesUrl', what: 'meeting notes', eg: 'Google Docs, Overleaf, Notion\u2026' },
    whiteboard: { own: 'ownWhiteboardUrl', made: 'whiteboardUrl', what: 'whiteboard', eg: 'Excalidraw, Miro, tldraw\u2026' } };
  function linkEntryHtml(key){
    var k = LINKS[key], cur = ws && ws[k.own] || '';
    return '<input type="url" id="linkInput" value="' + esc(cur) + '" placeholder="https://\u2026 your own ' + k.what + ' (' + k.eg + ')">' +
      '<p class="event-form-hint">' + (ws && ws[k.made] ? 'Leave it empty to use the ' + k.what + ' BOLD.OS made.' : ws && ws.noDocs ? 'Leave it empty for none.' : 'Leave it empty and BOLD.OS makes them, shared with the project\u2019s members.') + '</p>' + BOLD.linkNote();
  }
  function saveLink(){
    var key = editing, k = LINKS[key], fail = failer(), v = el('linkInput').value.trim();
    if (v && !/^https:\/\/\S+$/.test(v)) return fail('A web address starting https://');
    if (v === (ws && ws[k.own] || '')) { editing = false; render(); return; }
    var effects = [];
    if (ws && ws.eventId && key !== 'whiteboard') effects.push('Change the link in the meeting\u2019s Google Calendar invitation: Google may email its guests');
    if (!v && key !== 'whiteboard' && ws && !ws[k.made] && !ws.noDocs) effects.push('Make the ' + k.what + ' on Google Drive, shared with the project\u2019s members');
    (effects.length ? BOLD.confirmAction({ title: v ? 'Use your own ' + k.what + '?' : 'Use the ' + k.what + ' BOLD.OS makes?', go: 'Save', effects: effects }) : Promise.resolve(true)).then(function(ok){
      if (!ok) return;
      el('linkSave').disabled = true;
      var args = { action: 'links' }; args[key] = v;
      return callWorkspace(args).then(function(){ editing = false; render(); });
    }).catch(function(err){
      console.error('[BOLD Lab] saving the link failed', err);
      if (el('linkSave')) el('linkSave').disabled = false;
      fail((err && err.message) || 'Could not save \u2014 try again.');
    });
  }

  // The workspace's rows: meeting, slides, notes.
  function workspaceRows(){
    var setting = ws && ws.syncing, failed = ws && ws.error;
    var state = !wsLoaded ? '<span class="detail-muted">Loading\u2026</span>'
      : setting ? '<span class="detail-muted">Setting up\u2026</span>'
      : failed ? '<span class="detail-muted">' + esc(ws.error) + '</span>'
      : missing();
    var deck = ws && (ws.ownDeckUrl || ws.deckUrl), notes = ws && (ws.ownNotesUrl || ws.notesUrl);
    var retry = wsLoaded && !setting && (failed || !ws || !deck)
      ? act('<button class="btn-text detail-inline-edit" type="button" data-ws="setUp"' + (canEdit() && !wsBusy ? '' : ' disabled title="' + NOT_EDITOR + '"') + '>' + (failed ? 'Try again' : 'Set up') + '</button>')
      : '';
    var m = ws && ws.meeting;
    // Chosen but not in Google Calendar yet (the lab's Google account isn't connected, say).
    // Pausing cancels it in Google Calendar and keeps the time; resuming sends a new invitation.
    var pauseBtn = function(action){
      return act('<button class="btn-text detail-inline-edit" type="button" data-ws="' + action + '"' + (canEdit() && !wsBusy ? '' : ' disabled title="' + NOT_EDITOR + '"') + '>' + (action === 'pause' ? 'Pause' : 'Resume') + '</button>');
    };
    var meeting = m && ws.pausedAt && ws.group !== 'completed' ? esc(meetingTextLocal(m)) + ' <span class="detail-muted">\u00b7 paused</span>' + pauseBtn('resume')
      : m && !ws.eventId ? esc(meetingTextLocal(m)) + ' <span class="detail-muted">\u00b7 ' + (ws.group === 'completed' ? 'ended with the project' : 'not set up yet') + '</span>'
      : m ? esc(meetingTextLocal(m)) + pauseBtn('pause') +
        (ws.meetUrl ? ' \u00b7 <a href="' + esc(ws.meetUrl) + '" target="_blank" rel="noopener">' + meetLabel(m) + '</a>' : '') +
        (ws.eventLink ? ' \u00b7 <a href="' + esc(ws.eventLink) + '" target="_blank" rel="noopener">Calendar</a>' : '')
      : wsLoaded && !setting ? missing() + skipped('meeting') : state;
    var html = editableRow('meeting', 'Meeting', meeting, '',
      meetingEntryHtml(m) + suggestHtml() + (m ? '<button class="btn-text danger" type="button" id="meetingRemove">Remove the meeting</button>' : ''), 'meetingSave');
    // Slides and notes: the ones BOLD.OS makes, or the project's own (#151), each with Edit.
    var own = ' <span class="detail-muted">\u00b7 your own</span>';
    html += editableRow('deck', 'Slides', deck ? openLink(deck) + (ws.ownDeckUrl ? own : '') : state + (ws && ws.noDocs ? skipped('docs') : '') + retry, '', linkEntryHtml('deck'), 'linkSave');
    html += editableRow('notes', 'Meeting notes', notes ? openLink(notes) + (ws.ownNotesUrl ? own : '') : failed ? missing() : state, '', linkEntryHtml('notes'), 'linkSave');
    // Its whiteboard: the Excalidraw room BOLD.OS made for it (whiteboard.js), or its own.
    var board = ws && (ws.ownWhiteboardUrl || ws.whiteboardUrl);
    html += editableRow('whiteboard', 'Whiteboard', board ? openLink(board) + (ws.ownWhiteboardUrl ? own : '') : wsLoaded && !setting ? missing() : state, '', linkEntryHtml('whiteboard'), 'linkSave');
    // Set up part way (shared with some members, say): the error and Try again stay.
    if (failed && deck && !setting) html += row('Setting up', '<span class="detail-muted">' + esc(ws.error) + '</span>' + retry);
    return html;
  }

  // Every venue it went to, oldest first, each linked to its card on the board (the
  // latest's fields are the ones on this page); then submitting it to another.
  function venuesHtml(){
    var list = (ws && ws.venues) || [{ cardId: projectId, boardId: boardId, label: venueLabel, status: card.status, outcome: card.outcome }];
    var html = '<ul class="venue-list">' + list.map(function(v){
      if (!v.boardId) return '<li><span class="detail-muted">No venue yet</span></li>';
      var stage = OUTCOME_LABELS[v.outcome] || STAGE_LABELS[v.status] || '';
      return '<li><a href="audit-board.html#board=' + encodeURIComponent(v.boardId) + '&card=' + encodeURIComponent(v.cardId) + '">' + esc(v.label || v.boardId) + '</a>' +
        (stage ? ' <span class="detail-muted">\u00b7 ' + esc(stage) + '</span>' : '') + '</li>';
    }).join('') + '</ul>';
    if (editing === 'submit') {
      var taken = list.map(function(v){ return v.boardId; });
      var options = venues ? venues.filter(function(v){ return taken.indexOf(v.id) < 0; }) : null;
      html += !options ? '<span class="detail-muted">Loading venues\u2026</span>'
        : !options.length ? '<span class="detail-muted">No other venue on the board yet.</span>'
        : '<select id="submitVenue" aria-label="Venue">' + options.map(function(v){ return '<option value="' + esc(v.id) + '">' + esc(v.label) + '</option>'; }).join('') + '</select>' +
          '<div class="detail-hint">A new card there, registered by you, with this project\u2019s title, abstract, authors and links; its meeting, repository and people stay as they are.</div>';
      html += saveCancelHtml('submitSave');
    } else {
      // The Venues row's action, on its right with the others (detail-act).
      html += '<span class="detail-act"><button class="btn-text detail-inline-edit" type="button" data-edit="submit"' + (canEdit() ? '' : ' disabled title="' + NOT_EDITOR + '"') + '>Submit to a venue</button></span>';
    }
    return html;
  }

  var venues = null;   // the approved venues, loaded when submitting
  function loadVenues(){
    if (venues) return;
    callWorkspace({ action: 'venues' }).then(function(r){
      venues = (r.data && r.data.venues) || [];
      if (editing === 'submit') { render(); showEdited(); }
      if (editing && editing.indexOf('talk:') === 0) renderTalkOccasion();
    }).catch(function(err){ console.error('[BOLD Lab] loading the venues failed', err); venues = []; if (editing === 'submit') { render(); showEdited(); } });
  }

  // A new card at the chosen venue, made as the board makes one (card-model.js), with
  // this card's details; the server files it under this project.
  function submitToVenue(){
    var fail = failer(), venue = el('submitVenue') && el('submitVenue').value;
    if (!venue) return fail('Choose a venue.');
    var next = makeRegisteredCard({ name: me.displayName, email: me.email }, {
      title: card.title, abstractText: card.abstractText, keywords: card.keywords, slackChannel: card.slackChannel,
      computeEstimate: card.computeEstimate
    });
    ['authors', 'authorEmails', 'overleafLink', 'arxivLink', 'pitchLink', 'pitch', 'oneLiner', 'level', 'parents', 'problems', 'connection', 'fundingSources'].forEach(function(k){ if (card[k]) next[k] = card[k]; });
    el('submitSave').disabled = true;
    callWorkspace({ action: 'submit', venue: venue, card: next }).then(function(r){
      try { localStorage.removeItem(CACHE_KEY + me.email.toLowerCase()); } catch (e){}
      location.href = 'audit-board.html#board=' + encodeURIComponent(r.data.boardId) + '&card=' + encodeURIComponent(r.data.cardId);
    }).catch(function(err){
      console.error('[BOLD Lab] submitting to a venue failed', err);
      el('submitSave').disabled = false;
      fail((err && err.message) || 'Could not submit it \u2014 try again.');
    });
  }

  // Its GitHub repository: a link once there is one; until then editors choose its
  // template, as on the register form.
  function repoRow(){
    var linked = ws && (ws.repoUrl || ws.ownRepoUrl), url = linked ? (ws.repoUrl || ws.ownRepoUrl) : '';
    var value = linked ? '<a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(url.replace(/^https:\/\/github\.com\//, '')) + '</a>' +
        (ws.ownRepoUrl && !ws.repoUrl ? ' <span class="detail-muted">\u00b7 linked</span>' : '')
      : !wsLoaded ? '<span class="detail-muted">Loading\u2026</span>'
      : ws && ws.repoError ? '<span class="detail-muted">' + esc(ws.repoError) + '</span>'
      : ws && ws.repo && ws.syncing ? '<span class="detail-muted">Setting up\u2026</span>'
      : missing() + skipped('repo');
    var retry = ws && ws.repoError && ws.repo && !linked
      ? ' <button class="btn-text detail-inline-edit" type="button" data-ws="setUp"' + (canEdit() && !wsBusy ? '' : ' disabled title="' + NOT_EDITOR + '"') + '>Try again</button>' : '';
    // Once made, it stays.
    if (ws && ws.repoName) return row('Repository', value);
    return editableRow('repo', 'Repository', value + retry, '', repoEntryHtml(), 'repoSave');
  }

  function saveRepo(){
    var fail = failer(), repo = readRepoEntry();
    if (repo.error) return fail(repo.error);
    if (repo.mode === 'link') return sendRepo(repo, fail);   // only linked: nobody is told or given access
    BOLD.confirmAlways(repo.mode === 'existing'
      ? { title: 'Link the repository?', go: 'Link it', effects: [
        'Link bold-lab-ai/' + repo.name.replace(/^.*\//, '') + ' as the project\u2019s repository',
        'Give the project\u2019s people who linked their GitHub write access to it'] }
      : { title: 'Make the repository?', go: 'Make it', effects: [
        'Make the project\u2019s GitHub repository in bold-lab-ai, from the ' + repo.template + ' template'] }).then(function(ok){ if (ok) sendRepo(repo, fail); });
  }
  function sendRepo(repo, fail){
    el('repoSave').disabled = true;
    callWorkspace({ action: 'repo', repo: repo }).then(function(r){
      if (r.data && r.data.repoError) { el('repoSave').disabled = false; return fail(r.data.repoError); }
      editing = false; render();
    }).catch(function(err){
      console.error('[BOLD Lab] setting up the repository failed', err);
      el('repoSave').disabled = false;
      fail((err && err.message) || 'Could not save \u2014 try again.');
    });
  }

  // Whoever registered it, its authors and whoever joined.
  function memberEmails(){
    if (ws && ws.members) return ws.members;
    return [card.submittedBy && card.submittedBy.email].concat(card.authorEmails || []).filter(function(e, i, all){ return e && all.indexOf(e) === i; });
  }
  // Overview's: its Slack channel, and its announcement if that was skipped.
  function channelRows(){
    return (card.projectKind === 'pan' ? row('Linked projects', '<div id="panLinkedControls">Loading linked projects…</div>') : '') +
      editableRow('slack', 'Slack channel', card.slackChannel ? '<span id="slackChannel">' + esc(card.slackChannel) + '</span>' +
          (ws && me && (ws.slackSkipped || []).indexOf(me.email.toLowerCase()) >= 0 ? ' <span class="detail-muted">\u00b7 you skipped joining it</span>' + wsButton('slack', 'Join it') : '')
        : missing() + skipped('channel'),
        '', channelEntryHtml(card.slackChannel, card.projectKind), 'slackSave') +
      (ws && (ws.skipped || []).indexOf('announce') >= 0 ? row('Announcement', '<span class="detail-muted">Not announced in #all-active-projects</span>' + skipped('announce') +
        (canEdit() ? wsButton('announce', 'Announce') : '')) : '');
  }
  // Its team: its authors, in order, then whoever else is on it (its submitter, whoever joined, a
  // pan-project's linked ones), as [{ name, email }]. Team and authors are one (2026-12-10).
  function team(){
    var out = [], seen = {};
    function add(name, email){
      var k = String(email || name || '').toLowerCase();
      if (!k || seen[k]) return;
      seen[k] = true;
      var p = email && personByEmail(email);
      out.push({ name: name || (p && p.name) || email, email: email || '' });
    }
    (card.authors || []).forEach(function(a){ if (a) add(a.name, a.email); });
    if (card.submittedBy) add(card.submittedBy.name, card.submittedBy.email);
    memberEmails().forEach(function(e){ add('', e); });
    return out;
  }
  // A name, linked to their page when they're on BOLD's Slack.
  function personLink(name, email){
    var p = personByEmail(String(email || '').toLowerCase()), n = esc(name || (p && p.name) || email || '?');
    return p && p.slackId ? '<a href="person.html?id=' + encodeURIComponent(p.slackId) + '">' + n + '</a>' : n;
  }
  // The Team section: the team once, by role, its followers, then whoever has no role (Others). Short: a few names each;
  // whole: everyone, with their hours and what can be done. Invite someone is there either way.
  var ROLE_GROUPS = [['Leader', 'Main contributors'], ['Contributor', 'Contributors'], ['Supervisor', 'Supervisors'], ['Advisor', 'Advisors']];
  function moreText(n){ return n > 0 ? ' <span class="detail-muted">+' + n + ' more</span>' : ''; }
  function teamHtml(all){
    needPeople();
    var list = team().map(function(a){ return { name: a.name, email: a.email, commitment: a.email ? commitments[a.email.toLowerCase()] : null }; });
    teamShown = list;
    function names(people){
      if (!all) return people.length ? people.slice(0, NAMES_SHOWN).map(function(p){ return personLink(p.name, p.email); }).join(', ') + moreText(people.length - NAMES_SHOWN) : '<span class="detail-muted">None yet</span>';
      return people.length ? '<ul class="team-list">' + people.map(function(p){
        var c = p.commitment;
        return '<li><span>' + personLink(p.name, p.email) + (p.email && isMe(p.email) ? ' <small>(you)</small>' : '') +
          (c ? ' <span class="detail-muted">· ' + esc(String(c.hoursPerWeek)) + ' h/week' + (c.roles.length > 1 ? ' in total' : '') + '</span>' : '') + '</span>' + personButtons(p, list.indexOf(p)) + '</li>';
      }).join('') + '</ul>' : '<span class="detail-muted">None yet</span>';
    }
    var rows;
    if (!commitmentsLoaded) rows = row('People', names(list) + '<span class="detail-muted">' + (commitmentsError ? 'Couldn\u2019t load their roles' : 'Loading their roles\u2026') + '</span>');
    else {
      var none = list.filter(function(p){ return !p.commitment; });
      rows = ROLE_GROUPS.map(function(g){ return row(g[1], names(list.filter(function(p){ return p.commitment && p.commitment.roles.indexOf(g[0]) >= 0; }))); }).join('') +
        (none.length ? row('Others', names(none)) : '');
    }
    rows += row('Followers', followersHtml());
    var managers = list.filter(function(p){ return projectManagementSource(card, p.email); }).map(function(p){
      return personLink(p.name, p.email) + ' (' + projectManagementSource(card, p.email) + ')';
    });
    rows += row('Team management', (managers.length ? managers.join(', ') + '. ' : '') +
      'The submitter, authors, PIs and admins can invite people and remove joined members. Following or choosing a role gives no extra permissions.');
    return '<dl class="detail-grid">' + rows + '</dl>' +
      (window.BoldProjectInvite && (card.projectKind === 'pan' || R.levelOf(card) === 'project') ? '<div class="team-tools">' + BoldProjectInvite.html() + '</div>' : '');
  }
  // Beside a name in Team: the pencil, their role and hours (your own; anyone's, for its editors),
  // and the x, off the project (yourself: leaving it). Greyed, with why, when it can't be used.
  var teamShown = [];
  function sameEmail(a, b){ return String(a || '').toLowerCase() === String(b || '').toLowerCase(); }
  function isAuthorEntry(a, p){ return a && (p.email ? sameEmail(a.email, p.email) : !a.email && a.name === p.name); }
  function personButtons(p, i){
    var who = p.name || p.email || '?', mine = isMe(p.email), member = p.email && memberEmails().some(function(e){ return sameEmail(e, p.email); });
    var noEdit = !mine && !canEdit() ? NOT_EDITOR : !member ? 'Only someone on BOLD.OS has a role' : !commitmentsLoaded ? 'Their roles haven\u2019t loaded' : '';
    var leave = mine ? leaveState() : null;
    var author = (card.authors || []).some(function(a){ return isAuthorEntry(a, p); });
    var noDrop = mine ? (leave ? leave.why : 'You\u2019re on it through a linked project')
      : !canEdit() ? NOT_EDITOR
      : p.email && sameEmail(p.email, card.submittedBy && card.submittedBy.email) ? 'They registered it, so they stay on it'
      : author && card.status && authorsLocked() ? AUTHORS_LOCKED
      : !author && !((ws && ws.joined) || []).some(function(e){ return sameEmail(e, p.email); }) ? 'They\u2019re on it through a linked project' : '';
    var say = mine ? 'Leave the project' : 'Take ' + who + ' off the project';
    return ' <span class="team-acts">' + BOLD.pencilButton(' data-person-edit="' + i + '"', noEdit, mine ? 'your role' : who + '\u2019s role') +
      '<button type="button" class="btn-text pencil-edit" data-person-drop="' + i + '" aria-label="' + esc(say) + '" title="' + esc(noDrop || say) + '"' + (noDrop ? ' disabled' : '') + '>' +
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></span>';
  }
  el('projectBody').addEventListener('click', function(e){
    var b = e.target.closest('[data-person-edit],[data-person-drop]');
    if (!b || b.disabled) return;
    var drop = b.hasAttribute('data-person-drop'), p = teamShown[Number(b.getAttribute(drop ? 'data-person-drop' : 'data-person-edit'))];
    if (p) (drop ? dropPerson : editPerson)(p);
  });
  async function editPerson(p){
    var mine = isMe(p.email), email = p.email.toLowerCase();
    var value = await BoldCommitmentForm.prompt(mine ? card.title : p.name || p.email, commitments[email], { go: 'Save', legend: mine ? '' : 'Their commitment', follower: mine ? followerWhy() : undefined });
    if (!value) return;
    if (value.follower) return becomeFollower();
    try { await callWorkspace(Object.assign({ action: 'setCommitment', commitment: value }, mine ? {} : { email: email })); wsMsg = ''; }
    catch (err) { wsMsg = esc('Couldn\u2019t save the role: ' + ((err && err.message) || 'try again.')); }
    if (card && !editing) render();
  }
  // Follower, among your own roles (2026-12-11): off its team, and following it instead. Why not, or ''.
  function followerWhy(){
    var leave = leaveState();
    return !leave ? 'You\u2019re on it through a linked project' : leave.why || (BOLD.can('projects', 'list') ? '' : 'Your group only sees the projects it\u2019s on');
  }
  function becomeFollower(){
    var leave = WS_CONFIRM.leave(), off = followerWhy();
    if (off) { wsMsg = esc(off + '.'); render(); return; }
    BOLD.confirmAlways({ title: 'Follow \u201c' + card.title + '\u201d instead?', go: 'Follow', effects: ['Take you off its team'].concat(leave.effects,
      'Tell you of its new conversations, in your Inbox') }).then(async function(ok){
      if (!ok || wsBusy) return;
      wsBusy = true; wsMsg = ''; render();
      var left = false;
      try {
        await callWorkspace({ action: 'leave' });
        left = true;
        var r = await callWorkspace({ action: 'follow', slack: false });
        if (ws && r.data && r.data.followers) ws.followers = r.data.followers;
        wsMsg = 'You follow it now, and are off its team.';
      } catch (err) {
        console.error('[BOLD Lab] following instead failed', err);
        wsMsg = esc(left ? 'You left it, but following it didn\u2019t work: press Follow.' : BoldProjectJoin.leaveError(err, card.title));
      }
      wsBusy = false;
      if (!editing) render();
    });
  }
  function dropPerson(p){
    if (isMe(p.email)) return workspaceAction('leave');
    var who = p.name || p.email;
    BOLD.confirmAction({ title: 'Take ' + who + ' off the project?', go: 'Take off', effects: [
      'Take ' + who + ' off its meeting on Google Calendar' + (ws && ws.meeting ? '' : ', if it has one'),
      'Stop sharing its slides and notes with them'] }).then(async function(ok){
      if (!ok) return;
      try {
        if ((card.authors || []).some(function(a){ return isAuthorEntry(a, p); })) {
          var patch = { authors: card.authors.filter(function(a){ return !isAuthorEntry(a, p); }),
            authorEmails: (card.authorEmails || []).filter(function(e){ return !sameEmail(e, p.email); }), updatedAt: Date.now() };
          await projectRef().update(patch);
          Object.assign(card, patch);
          cachePut();
          // The Projects page's cached list may still have the old value.
          try { localStorage.removeItem(CACHE_KEY + me.email.toLowerCase()); } catch (e){}
        }
        if (((ws && ws.joined) || []).some(function(e){ return sameEmail(e, p.email); })) await callWorkspace({ action: 'drop', emails: [p.email.toLowerCase()] });
        wsMsg = '';
      } catch (err) {
        console.error('[BOLD Lab] taking someone off the project failed', err);
        wsMsg = esc('Couldn\u2019t take ' + who + ' off it: ' + ((err && err.message) || 'try again.'));
      }
      if (card && !editing) render();
    });
  }
  // Manage ▾: marking it ongoing (or back to approved), completed (or reopened), and removing it; each
  // item greyed with its reason under it when it can't be used. The items keep their ids (startProject,
  // completeProject, removeProject), wired in render.
  function manageHtml(){
    var done = !!(ws && ws.completedAt), items = [];
    var item = function(id, label, why, danger, attrs){
      return '<li role="none"><button role="menuitem" type="button"' + (id ? ' id="' + id + '"' : '') + (attrs || '') + (danger ? ' class="is-danger"' : '') + (why ? ' disabled' : '') + '>' + label +
        (why ? '<span class="manage-why">' + esc(why) + '</span>' : '') + '</button></li>';
    };
    // Ongoing (being worked on) or back to planned, before it's on a venue's board (then it's in submission).
    // (2026-11-04) Ongoing once its meeting, slides and notes are all there, on its own; marking it
    // ongoing first asks for whatever's missing (the "Set it up first" panel). Back to planned does nothing then.
    if (!done && !(ws && ws.boardId)) {
      var complete = !!(ws && !projectSetupMissing(ws).length), back = !!(ws && ws.startedAt) || complete;
      items.push(item('startProject', back ? 'Back to approved' : 'Mark as ongoing',
        !canEdit() ? NOT_EDITOR : !wsLoaded || wsBusy ? 'Loading\u2026' : back && complete ? 'Ongoing while it has a meeting, slides and notes' : ''));
    }
    // Marking it completed (or reopening it): its meeting is cancelled (or comes back).
    items.push(item('completeProject', done ? 'Reopen project' : 'Mark as completed', !canEdit() ? NOT_EDITOR : !wsLoaded || wsBusy ? 'Loading\u2026' : ''));
    // An ordinary project made a pan-project (its kind's editor, pan-projects.js; a pan-project's own badge switches it back).
    if (card.projectKind !== 'pan') items.push(item('panKindItem', 'Make it a pan-project', canEdit() ? '' : NOT_EDITOR));
    items.push('<li role="none" class="mast-menu-sep"></li>');
    // Leaving it (workspaceAction 'leave', through its data-ws).
    var leave = leaveState();
    if (leave) items.push(item('', 'Leave project', leave.why, false, ' data-ws="leave"' + (leave.author && !leave.why ? ' title="Takes you off its authors too"' : '')));
    items.push(item('removeProject', 'Remove project', canRemove() ? '' : NOT_SUBMITTER, true));
    var off = !canEdit() && !canRemove() && !(leave && !leave.why);
    return '<div class="detail-manage">' +
      '<button class="btn-text manage-link" type="button" id="manageBtn" aria-haspopup="true" aria-expanded="false" aria-controls="manageMenu"' +
        (off ? ' disabled title="' + NOT_EDITOR + '"' : '') + '>Manage <span aria-hidden="true">\u25be</span></button>' +
      '<ul class="mast-menu" id="manageMenu" role="menu" hidden>' + items.join('') + '</ul></div>';
  }
  function wireManage(){
    var btn = el('manageBtn'), menu = el('manageMenu');
    if (!btn || !menu) return;
    var open = function(yes){ menu.hidden = !yes; btn.setAttribute('aria-expanded', String(yes)); };
    btn.addEventListener('click', function(e){ e.stopPropagation(); open(menu.hidden); if (!menu.hidden) { var f = menu.querySelector('button:not([disabled])'); if (f) f.focus(); } });
    // An item closes it before its confirmation.
    menu.addEventListener('click', function(e){ if (e.target.closest('button:not([disabled])')) open(false); });
    menu.parentNode.addEventListener('keydown', function(e){ if (e.key === 'Escape' && !menu.hidden) { open(false); btn.focus(); } });
  }
  // Outside Manage closes it (once for the page: the menu is redrawn with the page).
  document.addEventListener('click', function(e){
    var m = el('manageMenu');
    if (m && !m.hidden && !e.target.closest('.detail-manage')) { m.hidden = true; if (el('manageBtn')) el('manageBtn').setAttribute('aria-expanded', 'false'); }
  });
  // Join, for whoever isn't on it (Leave is in Manage, leaveItem).
  function joinButton(){
    if (memberEmails().some(isMe)) return '';
    // A northstar or moonshot isn't joined (#248): its stepping stones are.
    if (R.levelOf(card) !== 'project') return '';
    return '<button class="btn-box is-primary" type="button" data-ws="join"' + (wsBusy || !wsLoaded ? ' disabled' : '') + '>Join project</button>';
  }
  // Follow, for whoever isn't on it (2026-12-11): its new conversations and its Slack channel, without joining
  // it; Following (pressed) stops it. Any level: a northstar is followed too.
  function following(){ return !!(ws && (ws.followers || []).some(isMe)); }
  function followButton(){
    if (memberEmails().some(isMe) || !ws || !BOLD.can('projects', 'list')) return '';
    var on = following();
    return '<button class="btn-box' + (on ? ' is-on' : '') + '" type="button" data-ws="' + (on ? 'unfollow' : 'follow') + '" aria-pressed="' + on + '"' +
      (on ? ' title="Stop following it"' : ' title="Hear of its new conversations without joining it"') + (wsBusy ? ' disabled' : '') + '>' +
      (on ? '\u2713 Following' : 'Follow') + '</button>';
  }
  // Following brings the Slack channel to whoever could join straight away (projectWorkspace's joinsStraightAway); not a pan-project's, private.
  function followSlack(){ return !!card.slackChannel && card.projectKind !== 'pan' && BOLD.can('projects', 'edit') && ['internal', 'staff', 'exec'].indexOf(BOLD.myGroup()) >= 0; }
  // Its followers, under its people: names, or nobody yet.
  function followersHtml(){
    var on = memberEmails().map(function(e){ return String(e).toLowerCase(); });
    var list = ((ws && ws.followers) || []).filter(function(e){ return on.indexOf(String(e).toLowerCase()) < 0; });
    if (!list.length) return '<span class="detail-muted">Nobody follows it yet.</span>';
    return list.map(function(e){ var p = personByEmail(String(e).toLowerCase()); return personLink(p && p.name, e) + (isMe(e) ? ' <small>(you)</small>' : ''); }).join(', ');
  }
  // Leave, in Manage, for whoever is on it: whoever joined and its authors (off its authors too). Its
  // submitter stays on it, and so do the authors of its paper past registration (projectWorkspace refuses
  // them): greyed, with why. → { why, author } or null (not on it, or on it only through a linked project).
  function leaveState(){
    if (!memberEmails().some(isMe)) return null;
    var author = isAuthor(), joined = ws && (ws.joined || []).some(isMe);
    var submitter = card.submittedBy && isMe(card.submittedBy.email);
    if (!submitter && !author && !joined) return null;
    return { author: author, why: submitter ? 'You registered it, so you stay on it'
      : author && card.status && authorsLocked() ? 'You\u2019re an author of its paper, past registration: its authors can\u2019t change now'
      : wsBusy || !wsLoaded ? 'Loading\u2026' : '' };
  }
  function isAuthor(){
    return (card.authorEmails || []).some(isMe) || (card.authors || []).some(function(a){ return a && isMe(a.email); });
  }

  function callWorkspace(args){
    try {
      return firebase.app().functions('europe-west2').httpsCallable('projectWorkspace')(Object.assign({ id: projectId, board: boardId || null }, args));
    } catch (e){ return Promise.reject(e); }
  }

  // Whoever's on it without a role and hours is asked for them, once each time they open it (2026-12-11).
  // They can put it off twice (counted in their browser, per project); after that they fill it in to go on.
  // A moment later, so someone joining has both their membership and their role in.
  var roleAsked = false;
  function needsRole(){
    return !roleAsked && card && wsSure && commitmentsSure && !editing && !wsBusy && !(ws && ws.completedAt) && !BOLD.viewAs() &&
      !(card.proposal && card.proposal.status !== 'approved') && me && me.email && memberEmails().some(isMe) &&
      !commitments[me.email.toLowerCase()] && !document.querySelector('dialog[open]');
  }
  function askRole(){
    if (!needsRole()) return;
    setTimeout(async function(){
      if (!needsRole()) return;
      roleAsked = true;
      var key = 'boldRoleLater:' + wsKey + ':' + me.email.toLowerCase(), later = 0;
      try { later = Number(localStorage.getItem(key)) || 0; } catch (e){}
      var value = await BoldCommitmentForm.prompt(card.title, null, { required: later >= 2, follower: followerWhy(), go: 'Save', cancel: 'Not now',
        lead: 'Add your role on this project and your hours a week' + (later >= 2 ? ' to continue.' : later === 1 ? '. You can put this off once more.' : '.') });
      if (!value) { try { localStorage.setItem(key, String(later + 1)); } catch (e){} return; }
      if (value.follower) return becomeFollower();
      try { await callWorkspace({ action: 'setCommitment', commitment: value }); wsMsg = 'Your role is saved.'; }
      catch (err) { wsMsg = esc('Couldn\u2019t save your role: ' + ((err && err.message) || 'try again from Team.')); }
      if (card && !editing) render();
    }, 1500);
  }

  // Once, and only for someone not on it yet; the address loses &join=1, so a reload doesn't join again.
  function maybeJoin(){
    if (!joinRequested || !card || !wsSure) return;
    joinRequested = false;
    try { history.replaceState(null, '', location.pathname + location.search + location.hash.replace(/&join=1(?=&|$)/, '')); } catch (e){}
    if (memberEmails().some(isMe)) { wsMsg = 'You\u2019re already on this project.'; return; }
    if (R.levelOf(card) !== 'project') { wsMsg = 'A ' + R.NAMES[R.levelOf(card)].toLowerCase() + ' isn\u2019t joined: join one of its stepping stones.'; return; }
    workspaceAction('join');
  }

  // Join, Leave, Set up / Try again.
  // What each of them does outside BOLD.OS, for BOLD.confirmAction.
  var WS_CONFIRM = {
    join: function(){ return { title: 'Join \u201c' + card.title + '\u201d?', go: 'Join', effects: [
      card.slackChannel ? { key: 'slack', text: 'Invite you to ' + card.slackChannel + ' on Slack' } : '',
      ws && ws.meeting ? 'Add you to its meeting on Google Calendar (Google emails you the invitation)' : '',
      'Share its slides and notes on Google Drive with you'].filter(Boolean) }; },
    leave: function(){ return BoldProjectJoin.leaveConfirm(card.title, isAuthor(), ws ? !!ws.meeting : undefined); },
    setUp: function(){ return { title: 'Set up the project?', go: 'Set up', effects: [
      ws && ws.meeting ? 'Make its meeting on Google Calendar, with a Meet link (Google emails its members the invitation)' : '',
      'Make its slides and notes on Google Drive, shared with its members',
      ws && ws.repo && !ws.repoName ? 'Make its GitHub repository' : ''].filter(Boolean) }; },
    pause: function(){ return { title: 'Pause the meeting?', go: 'Pause', effects: [
      'Take its upcoming dates off everyone\u2019s Google Calendar until it\u2019s resumed (the invitation and Meet link stay the same)'] }; },
    resume: function(){ return { title: 'Resume the meeting?', go: 'Resume', effects: ['Put its upcoming dates back on everyone\u2019s Google Calendar'] }; },
    announce: function(){ return { title: 'Announce \u201c' + card.title + '\u201d?', go: 'Announce', effects: ['Post it in #all-active-projects on Slack'] }; },
    slack: function(){ return { title: 'Join ' + card.slackChannel + '?', go: 'Join', effects: ['Invite you to ' + card.slackChannel + ' on Slack'] }; },
    follow: function(){ return { title: 'Follow \u201c' + card.title + '\u201d?', go: 'Follow', effects: [
      followSlack() ? { key: 'slack', text: 'Invite you to ' + card.slackChannel + ' on Slack' } : '',
      'Tell you of its new conversations, in your Inbox',
      'List you under its followers, for whoever sees the project'].filter(Boolean) }; },
    unfollow: function(){ return { title: 'Stop following \u201c' + card.title + '\u201d?', go: 'Stop following', effects: [
      'Stop telling you of its new conversations', 'Take you off its followers'].concat(card.slackChannel ? ['If you\u2019re in ' + card.slackChannel + ' on Slack, you stay in it: leave it there if you like'] : []) }; },
  };

  async function workspaceAction(action){
    if (wsBusy) return;
    if (!WS_CONFIRM[action]) return runWorkspaceAction(action, {});
    var commitment;
    if (action === 'join') {
      commitment = await BoldCommitmentForm.prompt(card.title);
      if (!commitment) return;
    }
    BOLD.confirmAlways(WS_CONFIRM[action]()).then(function(ok){ if (ok) runWorkspaceAction(action, ok.skip || {}, commitment); });
  }
  function runWorkspaceAction(action, skip, commitment){
    if (wsBusy) return;
    wsBusy = true; wsMsg = '';
    render();
    callWorkspace({ action: action, ...(commitment ? {commitment: commitment} : {}), slack: (action === 'join' || action === 'follow') && skip.slack ? false : undefined }).then(function(r){
      var d = r.data || {};
      wsBusy = false;
      if (action === 'slack') wsMsg = d.url ? 'You\u2019re in <a href="' + esc(d.url) + '" target="_blank" rel="noopener">' + esc(card.slackChannel) + '</a>.' : '';
      if (action === 'announce') wsMsg = 'Announced in #all-active-projects.';
      if (action === 'join' && d.slack) {
        wsMsg = d.slack.error ? esc(d.slack.error)
          : 'You\u2019re invited to the meeting' + (d.slack.url ? ' and in <a href="' + esc(d.slack.url) + '" target="_blank" rel="noopener">' + esc(card.slackChannel) + '</a>' : '') + '.';
      } else if (action === 'join') wsMsg = 'You\u2019re invited to the meeting.';
      if (action === 'leave') wsMsg = 'You left the project.';
      if (action === 'follow') wsMsg = 'You follow it' + (d.slack && d.slack.error ? ', but ' + esc(d.slack.error)
        : d.slack && d.slack.url ? ', and you\u2019re in <a href="' + esc(d.slack.url) + '" target="_blank" rel="noopener">' + esc(card.slackChannel) + '</a>' : '') + '.';
      if (action === 'unfollow') wsMsg = 'You no longer follow it.';
      // Following lives on the workspace, which the page listens to; this shows it at once.
      if ((action === 'follow' || action === 'unfollow') && ws && d.followers) ws.followers = d.followers;
      if (!editing) render();
    }).catch(function(err){
      console.error('[BOLD Lab] projectWorkspace ' + action + ' failed', err);
      wsBusy = false;
      wsMsg = esc(action === 'leave' ? BoldProjectJoin.leaveError(err, card.title) : (err && err.message) || 'That didn\u2019t work \u2014 try again.');
      if (!editing) render();
    });
  }

  // Suggest times (#323): the times that fit the project's Authors best, for the length and how often
  // chosen above (meetingTimes in functions/index.js: their free/busy calendars, from their profiles,
  // and the meetings BOLD.OS knows they have). Picking one fills in the day and time.
  var DAYS_LONG = { MO: 'Mondays', TU: 'Tuesdays', WE: 'Wednesdays', TH: 'Thursdays', FR: 'Fridays' };
  function suggestHtml(){
    return '<div class="pm-suggest"><button class="btn-text" type="button" id="pmSuggest">Suggest times</button><div id="pmSuggestions" aria-live="polite"></div></div>';
  }
  function suggestTimes(){
    var out = el('pmSuggestions'), go = el('pmSuggest');
    go.disabled = true; out.innerHTML = '<p class="detail-muted">Looking at the authors\u2019 calendars\u2026</p>';
    var names = function(a){ return a.map(esc).join(', '); };
    firebase.app().functions('europe-west2').httpsCallable('meetingTimes')({ id: projectId, board: boardId || null, minutes: Number(el('pmMinutes').value), every: Number(el('pmEvery').value) }).then(function(r){
      var d = r.data || {}, slots = d.slots || [];
      go.disabled = false;
      if (!el('pmSuggestions')) return;
      var how = function(s){
        if (!s.clash.length) return s.of === 1 ? 'free' : s.of === 2 ? 'both authors free' : 'all ' + s.of + ' authors free';
        return s.free + ' of ' + s.of + ' free \u00b7 ' + s.clash.map(function(c){ return esc(c.name) + ' busy ' + c.times + ' of 4'; }).join(', ');
      };
      out.innerHTML = (slots.length ? '<ul class="pm-slots">' + slots.map(function(s){
        return '<li><button type="button" class="pm-slot" data-day="' + esc(s.day) + '" data-time="' + esc(s.time) + '">' + esc(DAYS_LONG[s.day] || s.day) + ' ' + esc(s.time) + '</button> <span class="detail-muted">' + how(s) + '</span></li>';
      }).join('') + '</ul>' : '<p class="detail-muted">No time found.</p>') +
        '<p class="detail-muted pm-counted">Over its next 4 dates, weekdays 09:00\u201318:00. ' +
        (d.fromCalendar && d.fromCalendar.length ? 'From the calendars of ' + names(d.fromCalendar) + ', and everyone\u2019s BOLD.OS meetings. ' : 'From the authors\u2019 BOLD.OS meetings. ') +
        (d.boldOnly && d.boldOnly.length ? names(d.boldOnly) + (d.boldOnly.length === 1 ? ' hasn\u2019t' : ' haven\u2019t') + ' added a calendar (<a href="profile.html#linked-accounts">on their profile</a>). ' : '') +
        (d.failed && d.failed.length ? 'Couldn\u2019t read a calendar of ' + names(d.failed) + '. ' : '') + '</p>';
    }).catch(function(err){
      console.error('[BOLD Lab] suggesting meeting times failed', err);
      go.disabled = false;
      if (el('pmSuggestions')) el('pmSuggestions').innerHTML = '<p class="field-error">' + esc((err && err.message) || 'Couldn\u2019t suggest times \u2014 try again.') + '</p>';
    });
  }

  function saveMeeting(remove){
    var fail = failer(), meeting = null;
    if (!remove) {
      meeting = readMeetingEntry();
      if (meeting.error) return fail(meeting.error);
    }
    BOLD.confirmAlways(remove ? { title: 'Remove the meeting?', go: 'Remove', effects: ['Cancel it on Google Calendar: Google tells its guests'] }
      : { title: ws && ws.meeting ? 'Change the meeting?' : 'Add a meeting?', go: 'Save', effects: [ws && ws.meeting
        ? 'Change it on Google Calendar to ' + meetingTextLondon(meeting) + ': Google emails its guests the change'
        : 'Make it on Google Calendar, ' + meetingTextLondon(meeting) + ', ' + meetVia(meeting) + ': Google emails the project\u2019s members the invitation'] }).then(function(ok){
      if (ok) sendMeeting(meeting, fail);
    });
  }
  function sendMeeting(meeting, fail){
    el('meetingSave').disabled = true;
    callWorkspace({ action: 'meeting', meeting: meeting }).then(function(){
      editing = false; render();
    }).catch(function(err){
      console.error('[BOLD Lab] saving the meeting failed', err);
      el('meetingSave').disabled = false;
      fail((err && err.message) || 'Could not save \u2014 try again.');
    });
  }

  // Members and PIs/admins add, change and remove presentations (firestore.rules).
  var NOT_MEMBER = 'Join the project to add presentations';
  function canTalk(){ return fullWrite || memberEmails().some(isMe); }

  // The occasion, linked to its event's page or its venue's board.
  function occasionHtml(t){
    var o = t.occasion;
    if (!o) return esc(OLD_KINDS[t.kind] || '');
    if (o.kind === 'event') {
      // The exact talk or session on the event's programme, when it was one.
      var href = o.talkSlug ? 'talk.html?talk=' + encodeURIComponent(o.talkSlug)
        : o.sessionSlug ? 'session.html?session=' + encodeURIComponent(o.sessionSlug)
        : 'event.html?event=' + encodeURIComponent(o.id);
      return '<a href="' + href + '">' + esc(o.label) + (o.sessionTitle ? ' \u00b7 ' + esc(o.sessionTitle) : '') + '</a>';
    }
    if (o.kind === 'venue') return '<a href="audit-board.html#board=' + encodeURIComponent(o.id) + '">' + esc(o.label) + '</a>';
    return esc(o.label);
  }

  // The released events, newest first (as the sidebar lists them), and the venues.
  function loadOccasions(){
    loadVenues();
    if (events) return;
    db.collection('events').where('hidden', '==', false).where('visibleTo', 'in', BOLD.visibleLevels()).get().then(function(snap){
      events = snap.docs.map(function(d){ return d.data(); }).filter(function(e){ return e.slug && e.title; })
        .sort(function(a, b){ return a.startDate < b.startDate ? 1 : a.startDate > b.startDate ? -1 : 0; });
      if (editing && editing.indexOf('talk:') === 0) { renderTalkOccasion(); fillSessions(); }
    }).catch(function(err){ console.error('[BOLD Lab] loading the events failed', err); events = []; });
  }

  // The occasion menu: events, then venues, then Other (with its name field).
  function occasionOptionsHtml(cur){
    var opt = function(value, label){ return '<option value="' + esc(value) + '"' + (value === cur ? ' selected' : '') + '>' + esc(label) + '</option>'; };
    return (events && events.length ? '<optgroup label="Events">' + events.map(function(e){ return opt('event:' + e.slug, e.title); }).join('') + '</optgroup>' : '') +
      (venues && venues.length ? '<optgroup label="Venues">' + venues.map(function(v){ return opt('venue:' + v.id, v.label); }).join('') + '</optgroup>' : '') +
      opt('other', 'Other');
  }
  function occasionValue(t){
    var o = t && t.occasion;
    return o && o.kind !== 'other' ? o.kind + ':' + o.id : 'other';
  }
  function renderTalkOccasion(){
    var sel = el('talkOccasion');
    if (!sel) return;
    // The choice so far: the saved one, or what was picked (kept while the lists load).
    var cur = sel.getAttribute('data-value');
    sel.innerHTML = occasionOptionsHtml(cur);
    el('talkOther').hidden = sel.value !== 'other';
  }
  // → { kind, id, label } or { error }.
  function readOccasion(){
    var v = el('talkOccasion').value;
    if (v === 'other') {
      var name = el('talkOther').value.trim();
      return name ? { kind: 'other', id: '', label: name.slice(0, 200) } : { error: 'Name the venue.' };
    }
    var kind = v.split(':')[0], id = v.slice(kind.length + 1);
    var list = kind === 'event' ? (events || []).map(function(e){ return { id: e.slug, label: e.title }; }) : (venues || []);
    var hit = list.filter(function(x){ return x.id === id; })[0];
    if (!hit) return { error: 'Choose the venue.' };
    var o = { kind: kind, id: id, label: hit.label };
    var s = kind === 'event' && pickedSession(), t = s && pickedTalk();
    if (s) { o.sessionSlug = s.slug; o.sessionTitle = s.title.slice(0, 200); }
    if (t) { o.talkSlug = t.slug; o.talkTitle = t.title.slice(0, 200); }
    return o;
  }

  // An event's sessions, in programme order (its days and slots), and a session's
  // talks: the event's own (collabWeekSessions, collabWeekTalks), loaded as needed.
  var sessionsBy = {}, talksBy = {};
  function loadSessions(eventSlug){
    if (sessionsBy[eventSlug]) return Promise.resolve(sessionsBy[eventSlug]);
    var ev = (events || []).filter(function(e){ return e.slug === eventSlug; })[0] || {};
    return db.collection('collabWeekSessions').where('eventSlug', '==', eventSlug).get().then(function(snap){
      var bySlug = {};
      snap.docs.forEach(function(d){ var x = d.data(); if (!x.removed) bySlug[d.id] = x; });
      var list = [];
      (ev.days || []).forEach(function(day){
        (day.slots || []).forEach(function(slot){
          (slot.sessions || []).forEach(function(slug){
            if (bySlug[slug]) { list.push({ slug: slug, title: bySlug[slug].title || slug, date: day.date || '', start: slot.start || '', type: bySlug[slug].type || '' }); delete bySlug[slug]; }
          });
        });
      });
      // Any not on the schedule (yet) come last.
      Object.keys(bySlug).forEach(function(slug){ list.push({ slug: slug, title: bySlug[slug].title || slug, date: '', start: '', type: bySlug[slug].type || '' }); });
      return (sessionsBy[eventSlug] = list);
    });
  }
  function loadTalks(sessionSlug){
    if (talksBy[sessionSlug]) return Promise.resolve(talksBy[sessionSlug]);
    return db.collection('collabWeekTalks').where('sessionSlug', '==', sessionSlug).get().then(function(snap){
      return (talksBy[sessionSlug] = snap.docs.map(function(d){ return Object.assign({ slug: d.id }, d.data()); })
        .filter(function(t){ return !t.removed; })
        .map(function(t){
          var names = (t.speakers || []).map(function(p){ return p.name || p.email; }).filter(Boolean).join(', ') || t.speaker || '';
          return { slug: t.slug, title: t.title || 'Untitled talk', type: t.type || '', speakers: names, slidesUrl: t.presentationUrl || '' };
        }));
    });
  }
  function pickedSession(){
    var v = el('talkSession') && el('talkSession').value, ev = el('talkOccasion').value.slice(6);
    return v ? (sessionsBy[ev] || []).filter(function(s){ return s.slug === v; })[0] || null : null;
  }
  function pickedTalk(){
    var s = pickedSession(), v = el('talkTalk') && el('talkTalk').value;
    return s && v ? (talksBy[s.slug] || []).filter(function(t){ return t.slug === v; })[0] || null : null;
  }

  // Shows a form row (its dt and dd) or hides it.
  function showRow(ddId, on){ var dd = el(ddId); if (dd) { dd.hidden = !on; dd.previousElementSibling.hidden = !on; } }

  // The Session menu for the chosen event, and the Talk menu for the chosen session.
  var dayFmt = function(iso){ return iso ? new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : ''; };
  function fillSessions(){
    var occ = el('talkOccasion').value, sel = el('talkSession');
    if (occ.indexOf('event:') !== 0) { showRow('talkSessionRow', false); showRow('talkTalkRow', false); return; }
    showRow('talkSessionRow', true);
    if (!events) return;   // called again once they're in: the order comes from their schedule
    var ev = occ.slice(6);
    loadSessions(ev).then(function(list){
      if (el('talkOccasion').value !== occ) return;
      var cur = sel.getAttribute('data-value') || '';
      sel.innerHTML = '<option value="">Not a session on its programme</option>' + list.map(function(s){
        return '<option value="' + esc(s.slug) + '"' + (s.slug === cur ? ' selected' : '') + '>' + esc([dayFmt(s.date), s.start, s.title].filter(Boolean).join(' \u00b7 ')) + '</option>';
      }).join('');
      fillTalks();
    }).catch(function(err){ console.error('[BOLD Lab] loading the sessions failed', err); });
  }
  function fillTalks(){
    var s = pickedSession(), sel = el('talkTalk');
    if (!s) { showRow('talkTalkRow', false); return; }
    loadTalks(s.slug).then(function(list){
      if (pickedSession() !== s) return;
      // A keynote's or an oral's one talk is the session itself.
      if (!list.length) { showRow('talkTalkRow', false); return; }
      showRow('talkTalkRow', true);
      var cur = sel.getAttribute('data-value') || '';
      sel.innerHTML = '<option value="">The whole session</option>' + list.map(function(t){
        return '<option value="' + esc(t.slug) + '"' + (t.slug === cur ? ' selected' : '') + '>' + esc(t.title + (t.speakers ? ' \u2014 ' + t.speakers : '')) + '</option>';
      }).join('');
      if (cur) fillFromTalk();
    }).catch(function(err){ console.error('[BOLD Lab] loading the talks failed', err); });
  }

  // Choosing a talk fills in what the programme knows, except what was typed here.
  var typed = {};
  // A presentation of a talk on an event's programme is that talk: its title, type,
  // speakers and slides are the talk's, shown here and edited on its page.
  var TALK_OWN = ['talkTitle', 'talkType', 'talkPresenter', 'talkSlides'];
  function fillFromTalk(){
    var s = pickedSession(), t = pickedTalk();
    var set = function(id, v){ if (v && !typed[id]) el(id).value = v; };
    if (s) set('talkDate', s.date);
    if (t) {
      el('talkTitle').value = t.title; el('talkType').value = t.type || ''; el('talkPresenter').value = t.speakers; el('talkSlides').value = t.slidesUrl;
    }
    TALK_OWN.forEach(function(id){ el(id).disabled = !!t; });
    var up = document.querySelector('.talk-form .pu-btn');
    if (up) up.disabled = !!t;
    var note = el('talkFromTalk');
    if (note) {
      note.hidden = !t;
      if (t) note.innerHTML = 'Title, type, speakers and slides are the talk\u2019s: <a href="talk.html?talk=' + encodeURIComponent(t.slug) + '">edit them on its page</a>.';
    }
  }

  function talkFormHtml(t){
    t = t || { title: '', date: new Date().toISOString().slice(0, 10), presenter: me && me.displayName || '', occasion: null, slidesUrl: '', recordingUrl: '' };
    var input = function(id, type, v, ph){ return '<input type="' + type + '" id="' + id + '" value="' + esc(v || '') + '"' + (ph ? ' placeholder="' + ph + '"' : '') + '>'; };
    var o = t.occasion || {};
    // Where it was given first: choosing a talk there fills in the rest.
    return '<dl class="detail-grid talk-form">' +
      row('Venue', '<select id="talkOccasion" data-value="' + esc(occasionValue(t)) + '">' + occasionOptionsHtml(occasionValue(t)) + '</select>' +
        '<input type="text" id="talkOther" placeholder="e.g. a workshop or an invited talk" value="' + esc(t.occasion && t.occasion.kind === 'other' ? t.occasion.label : '') + '"' + (occasionValue(t) === 'other' ? '' : ' hidden') + '>') +
      row('Session', '<select id="talkSession" data-value="' + esc(o.sessionSlug || '') + '"><option value="">Loading\u2026</option></select>', ' id="talkSessionRow" hidden') +
      row('Talk', '<select id="talkTalk" data-value="' + esc(o.talkSlug || '') + '"></select><p class="detail-hint" id="talkFromTalk" hidden></p>', ' id="talkTalkRow" hidden') +
      row('Title', input('talkTitle', 'text', t.title)) +
      row('Type', '<select id="talkType"><option value="">\u2014</option>' + PRES_TYPES.map(function(x){
        return '<option value="' + x[0] + '"' + (x[0] === t.type ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>') +
      row('Presenter', input('talkPresenter', 'text', t.presenter)) +
      row('Date', input('talkDate', 'date', t.date)) +
      row('Slides', input('talkSlides', 'url', t.slidesUrl, 'https://\u2026') +
        BoldPresentationUpload.html('detail-hint')) +
      row('Recording', input('talkRecording', 'url', t.recordingUrl, 'https://\u2026 (optional)') + BOLD.linkNote()) +
      '</dl>' + saveCancelHtml('talkSave');
  }

  // The talks the presentations are of, as they are now on their event's programme.
  var liveTalks = {};
  function loadLiveTalks(){
    talks.forEach(function(t){
      var slug = t.occasion && t.occasion.talkSlug;
      if (!slug || liveTalks[slug]) return;
      liveTalks[slug] = { loading: true };
      db.collection('collabWeekTalks').doc(slug).get().then(function(snap){
        var x = snap.exists ? snap.data() : null;
        liveTalks[slug] = x ? { title: x.title || '', type: x.type || '', slidesUrl: x.presentationUrl || '',
          presenter: (x.speakers || []).map(function(p){ return p.name || p.email; }).filter(Boolean).join(', ') || x.speaker || '' } : { gone: true };
        if (card && !editing) render();
      }).catch(function(err){ console.error('[BOLD Lab] loading a presented talk failed', err); });
    });
  }
  // A presentation as shown: a talk's own details from the talk itself.
  function shown(t){
    var live = t.occasion && t.occasion.talkSlug && liveTalks[t.occasion.talkSlug];
    if (!live || live.loading || live.gone) return t;
    return Object.assign({}, t, { title: live.title || t.title, type: live.type, presenter: live.presenter, slidesUrl: live.slidesUrl || t.slidesUrl });
  }
  function typeLabel(k){ var x = PRES_TYPES.filter(function(p){ return p[0] === k; })[0]; return x ? x[1] : ''; }

  function presentationsHtml(all){
    needTalks();
    var off = canTalk() ? '' : ' disabled title="' + NOT_MEMBER + '"';
    var html = '<div class="detail-abstract-label">Presentations' +
      (editing === 'talk:new' ? '' : act('<button class="btn-text detail-inline-edit" type="button" data-talk="new"' + off + '>' + (all ? '+ Add presentation' : '+ Add') + '</button>')) + '</div>';
    if (editing === 'talk:new') html += '<div class="talk-edit">' + talkFormHtml() + '</div>';
    if (!talks.length && editing !== 'talk:new') return html + (groupTalks.length ? (all ? groupTalksHtml() : '<p class="detail-muted">' + groupTalks.length + ' at group meetings</p>') : talksLoaded ? missing() : '<span class="detail-muted">Loading\u2026</span>');
    html += '<ul class="talk-list">' + (all ? talks : talks.slice(0, TALKS_SHOWN)).map(function(t){
      if (editing === 'talk:' + t.id) return '<li class="talk-edit">' + talkFormHtml(t) + '</li>';
      t = shown(t);
      var title = t.slidesUrl ? '<a href="' + esc(t.slidesUrl) + '" target="_blank" rel="noopener">' + esc(t.title) + '</a>' : esc(t.title);
      var when = new Date(t.date + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
      var occasion = occasionHtml(t);
      return '<li id="pres-' + esc(t.id) + '"' + (t.id === presWanted ? ' class="is-target"' : '') + '><div class="talk-when">' + esc(when) + (occasion ? ' \u00b7 ' + occasion : '') + (typeLabel(t.type) ? ' \u00b7 ' + typeLabel(t.type) : '') + '</div>' +
        '<div class="talk-title">' + title + (t.presenter ? ' <span class="detail-muted">\u2014 ' + esc(t.presenter) + '</span>' : '') + BOLD.agents.tagHtml(t) + '</div>' +
        (!all ? '' : '<div class="talk-actions">' +
          (t.recordingUrl ? '<a href="' + esc(t.recordingUrl) + '" target="_blank" rel="noopener">Recording</a>' : '') +
          '<button class="btn-text" type="button" data-talk="' + esc(t.id) + '"' + off + '>Edit</button>' +
          '<button class="btn-text danger" type="button" data-talk-remove="' + esc(t.id) + '"' + (canTalk() || (t.by && isMe(t.by.email)) ? '' : off) + '>Remove</button>' +
        '</div>') + '</li>';
    }).join('') + '</ul>';
    var rest = Math.max(0, talks.length - TALKS_SHOWN) + groupTalks.length;
    return html + (all ? groupTalksHtml() : rest ? '<p>' + moreText(rest) + '</p>' : '');
  }

  function groupTalksHtml(){
    if (!groupTalks.length) return '';
    return '<div class="detail-abstract-label">Group meetings</div><ul class="talk-list">' + groupTalks.map(function(s){
      var url = 'group-meetings.html?date=' + encodeURIComponent(s.meetingId) + '&slot=' + encodeURIComponent(s.slotNumber);
      return '<li><div class="talk-when">' + esc(s.date || s.meetingId) + ' · ' + esc(s.outcome === 'presented' ? 'Presented' : s.outcome === 'did-not-present' ? 'Did not present' : 'Unconfirmed') + '</div>' +
        '<div class="talk-title"><a href="' + url + '">' + esc(s.topic || 'Topic to come') + '</a></div>' +
        '<div class="talk-actions">' + (s.slidesUrl ? '<a href="' + esc(s.slidesUrl) + '" target="_blank" rel="noopener">Slides</a>' : 'Slides not added') +
        ' · <a href="' + url + '">Edit on rota</a></div></li>';
    }).join('') + '</ul>';
  }

  function talksRef(){ return db.collection('projectWorkspaces').doc(wsKey).collection('presentations'); }

  function saveTalk(){
    var fail = failer(), id = editing.slice(5), v = function(x){ return el(x).value.trim(); };
    var occasion = readOccasion();
    if (occasion.error) return fail(occasion.error);
    var t = { title: v('talkTitle'), type: v('talkType'), date: v('talkDate'), presenter: v('talkPresenter'), occasion: occasion, slidesUrl: v('talkSlides'), recordingUrl: v('talkRecording') };
    if (!t.title) return fail('Give it a title.');
    if (!/^\d{4}-\d\d-\d\d$/.test(t.date)) return fail('Choose a date.');
    if ([t.slidesUrl, t.recordingUrl].some(function(u){ return u && !/^https?:\/\//i.test(u); })) return fail('Enter full links, starting with https://');
    var old = talks.filter(function(x){ return x.id === id; })[0];
    t.by = old ? old.by : { email: me.email, name: me.displayName || '' };
    if (old && old.byAgent) t.byAgent = old.byAgent;
    t.at = Date.now();
    var btn = el('talkSave');
    btn.disabled = true;
    // An older project has no workspace yet: set it up first (its members are what the rules check).
    (ws ? Promise.resolve() : callWorkspace({ action: 'setUp' })).then(function(){
      return old ? talksRef().doc(id).set(t) : talksRef().add(t);
    }).then(function(){ editing = false; render(); }).catch(function(err){
      console.error('[BOLD Lab] saving the presentation failed', err);
      btn.disabled = false;
      fail(err && err.code === 'permission-denied' ? NOT_MEMBER + '.' : 'Could not save \u2014 try again.');
    });
  }

  function removeTalk(id){
    var t = talks.filter(function(x){ return x.id === id; })[0];
    if (!t || !window.confirm('Remove "' + t.title + '"?')) return;
    talksRef().doc(id).delete().catch(function(err){
      console.error('[BOLD Lab] removing the presentation failed', err);
      window.alert('Could not remove it \u2014 try again.');
    });
  }

  function watchWorkspace(){
    var key = card && (card.projectId || projectId);
    if (!db || !key || !me || key === wsKey) return;
    if (wsUnsub) wsUnsub();
    stopTalks();
    wsKey = key;
    if (commitmentsUnsub) commitmentsUnsub();
    commitments = {}; commitmentsLoaded = false; commitmentsError = false; commitmentsSure = wsSure = false;
    commitmentsUnsub = db.collection('projectWorkspaces').doc(key).collection('commitments').onSnapshot({ includeMetadataChanges: true }, function(snap){
      var same = commitmentsLoaded && !snap.docChanges().length;
      commitmentsSure = !snap.metadata.fromCache;
      commitments = Object.fromEntries(snap.docs.map(function(d){ return [d.id, d.data()]; }));
      commitmentsLoaded = true; commitmentsError = false;
      if (!same && card && !editing) render();
      askRole();
    }, function(err){
      console.error('[BOLD Lab] loading project commitments failed', err);
      commitments = {}; commitmentsLoaded = false; commitmentsError = true;
      if (card && !editing) render();
    });
    if (BOLD.monitor) BOLD.monitor.page('project:' + key);   // every venue's card is the one project
    wsUnsub = db.collection('projectWorkspaces').doc(key).onSnapshot({ includeMetadataChanges: true }, function(snap){
      var now = snap.exists ? snap.data() : null, same = wsLoaded && wsSure === !snap.metadata.fromCache && JSON.stringify(now) === JSON.stringify(ws);
      ws = now;
      wsLoaded = true; wsSure = !snap.metadata.fromCache;
      // An earlier venue's card: the project page is its latest one's.
      if (wsSure && ws && ws.cardId && (ws.cardId !== projectId || (ws.boardId || null) !== (boardId || null))) {
        location.replace('project.html#id=' + encodeURIComponent(ws.cardId) + (ws.boardId ? '&board=' + encodeURIComponent(ws.boardId) : '') +
          (tab !== 'overview' ? '&tab=' + tab : sectionWanted ? '&tab=' + sectionWanted : '') + (joinRequested ? '&join=1' : '') + (presWanted ? '&pres=' + presWanted : ''));
        location.reload();
        return;
      }
      var joining = joinRequested;
      maybeJoin();
      askRole();
      if ((!same || joining) && card && !editing) render();
    }, function(err){
      wsSure = false;
      if (card && !editing) render();
      console.error('[BOLD Lab] loading the meeting failed', err);
    });
  }
  function stopTalks(){ if (talksUnsub) talksUnsub(); talksUnsub = null; talksFor = ''; talks = []; groupTalks = []; talksLoaded = false; }
  // Its presentations, and its group meetings' talks: loaded once Overview is open.
  function needTalks(){
    if (!wsKey || talksFor === wsKey) return;
    stopTalks();
    talksFor = wsKey;
    talksUnsub = talksRef().onSnapshot(function(snap){
      talksLoaded = true;
      talks = snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); })
        .sort(function(a, b){ return (b.date || '').localeCompare(a.date || '') || (b.at || 0) - (a.at || 0); });
      loadLiveTalks();
      if (card && !editing) render();
      var target = presWanted && document.getElementById('pres-' + presWanted);
      if (target && !presScrolled) { presScrolled = true; target.scrollIntoView({ block: 'center' }); }
    }, function(err){ talksLoaded = true; console.error('[BOLD Lab] loading the presentations failed', err); if (card && !editing) render(); });
    var groupProject = wsKey;
    firebase.app().functions('europe-west2').httpsCallable('groupRotaSnapshot')({ projectId: groupProject }).then(function(result){
      if (talksFor !== groupProject) return;
      groupTalks = (result.data.slots || []).filter(function(slot){ return slot.projectId === groupProject; })
        .sort(function(a,b){ return (b.date || '').localeCompare(a.date || ''); });
      if (card && !editing) render();
    }).catch(function(err){
      // No rota yet (its series not attached), or not visible to them: no group meeting talks to show.
      if (err && (err.code === 'functions/failed-precondition' || err.code === 'functions/permission-denied')) return;
      console.error('[BOLD Lab] loading group meeting talks failed', err);
    });
  }

  // Its paper's acknowledgments (partnerships-model.js), from the partnerships and its authors' own funding.
  var ackCatalog = null, ackCatalogAsked = false, ackFailed = false;
  var ackMembers = {}, ackUnread = [], ackMembersFor = '', ackMembersReady = '';
  var ackNameStyle = 'initials', ackFormat = 'text', ackSaving = false, ackErr = '';
  function loadAckCatalog(){
    if (ackCatalogAsked || !db) return;
    ackCatalogAsked = true;
    db.collection('partnerships').get().then(function(snap){
      ackCatalog = window.BoldPartnerships.sortPartnerships(snap.docs.map(function(d){ return Object.assign({}, d.data(), { id: d.id }); }));
    }).catch(function(err){
      console.error('[BOLD Lab] loading the partnerships failed', err);
      ackFailed = true;
    }).then(function(){ if (card && !editing) render(); });
  }
  function projectAuthorsList(){
    if (!card) return [];
    if (card.authors && card.authors.length) return card.authors;
    return card.submittedBy ? [card.submittedBy] : [];
  }
  function ackKey(){
    return projectAuthorsList().map(function(a){ return String((a && a.email) || '').trim().toLowerCase(); })
      .filter(function(e, i, all){ return e && all.indexOf(e) === i; }).sort().join(',');
  }
  function loadAckMembers(){
    var key = ackKey();
    if (!db || key === ackMembersFor) return;
    ackMembersFor = key;
    if (!key) return;
    var unread = [];
    Promise.all(key.split(',').map(function(e){
      return db.collection('members').doc(e).get()
        .then(function(snap){ if (snap.exists) ackMembers[e] = snap.data(); else delete ackMembers[e]; })
        .catch(function(err){ console.warn('[BOLD Lab] reading an author\u2019s funding failed', err); unread.push(e); });
    })).then(function(){
      if (key !== ackMembersFor) return;
      ackUnread = unread; ackMembersReady = key;
      if (card && !editing) render();
    });
  }
  // Why there's nothing to show of them yet (not theirs to see, loading, failed), or ''.
  function acksWait(){
    if (!BOLD.can('partnerships', 'view')) return '<p class="ack-note">' + esc(BOLD.cannotReason('partnerships', 'view')) + '</p>';
    loadAckCatalog();
    if (ackFailed) return '<p class="ack-missing">Couldn\u2019t load the funding sources. Reload the page to try again.</p>';
    return ackCatalog ? '' : '<p class="ack-note">Loading\u2026</p>';
  }
  // In the right bar: what this project used, each a tick.
  function ackPicksHtml(){
    if (!window.BoldPartnerships || !card) return '';
    var wait = acksWait();
    if (wait) return wait;
    var opts = ackCatalog.filter(function(p){ return p && p.ack && p.ack.scope === 'project'; });
    var selected = Array.isArray(card.fundingSources) ? card.fundingSources : [], can = canEdit();
    return (opts.length ? '<div class="ack-project-picks">' + opts.map(function(p){
      return '<label class="' + (can ? '' : 'is-off') + '"' + (can ? '' : ' title="' + esc(NOT_EDITOR) + '"') + '>' +
        '<input type="checkbox" class="tick ack-proj-check" value="' + esc(p.id) + '"' + (selected.indexOf(p.id) !== -1 ? ' checked' : '') +
        (can && !ackSaving ? '' : ' disabled') + '> <span>' + esc(p.name + (p.ack.grantId ? ' [' + p.ack.grantId + ']' : '')) + '</span></label>';
    }).join('') + '</div>' : '<p class="ack-note">None to choose from yet. Add them on <a href="partnerships.html">Partnerships</a>.</p>') +
      (ackErr ? '<p class="field-error">' + esc(ackErr) + '</p>' : '');
  }
  // At the end of the pitch: the text, from what's ticked, the lab's own funding and its authors'.
  function acksHtml(){
    if (!window.BoldPartnerships || !card || !BOLD.can('partnerships', 'view')) return '';
    var part = function(body){ return '<section class="pj-pitch-piece pj-acks" id="projectAcks"><h3 class="pj-pitch-h">Acknowledgments</h3><div class="pj-pitch-text detail-acks">' + body + '</div></section>'; };
    var wait = acksWait();
    loadAckMembers();
    if (wait || ackKey() !== ackMembersReady) return part(wait || '<p class="ack-note">Loading\u2026</p>');
    var M = window.BoldPartnerships;
    var list = ackCatalog;
    var selected = Array.isArray(card.fundingSources) ? card.fundingSources : [];
    // An author whose profile couldn't be read is said to be, not counted as without funding.
    var unread = projectAuthorsList().filter(function(a){ return a && ackUnread.indexOf(String(a.email || '').trim().toLowerCase()) !== -1; })
      .map(function(a){ return a.name || 'an author'; });
    var compileAs = function(style){ return M.compileProjectAcks({ authors: projectAuthorsList(), membersByEmail: ackMembers, projectSources: selected, partnerships: list, nameStyle: style }); };
    var compiled = compileAs(ackNameStyle);
    // Initials | Full names only when it changes the wording (an author's own funding names them).
    var namesMatter = compiled.text !== compileAs(ackNameStyle === 'full' ? 'initials' : 'full').text;
    var without = compiled.authorsWithoutFunding.filter(function(n){ return unread.indexOf(n) === -1; });
    var latex = ackFormat === 'latex';
    // Read as any part of the pitch; LaTeX, to copy into the paper with its references, a click away.
    var to = function(attr, val, label){ return '<button type="button" class="btn-text" ' + attr + '="' + val + '">' + label + '</button>'; };
    var boxHtml = !compiled.hasAcks ? '<span class="detail-muted">Nothing to acknowledge yet</span>'
      : (latex ? BOLD.copyBoxHtml(compiled.latex) + (compiled.bibtex ? '<p class="ack-note">Add to your references:</p>' + BOLD.copyBoxHtml(compiled.bibtex) : '')
        : '<div class="abstract-render">' + esc(compiled.text) + '</div>') +
        '<p class="ack-as">' + (latex ? to('data-ack-fmt', 'text', 'Show as text') : to('data-ack-fmt', 'latex', 'Show as LaTeX')) +
          (namesMatter ? (ackNameStyle === 'full' ? to('data-ack-names', 'initials', 'Authors by initials') : to('data-ack-names', 'full', 'Authors by full name')) : '') + '</p>';
    var missingHtml = (unread.length ? '<p class="ack-missing">Incomplete: couldn\u2019t read the funding of ' + unread.map(esc).join(', ') + '. Reload the page to try again.</p>' : '') +
      (without.length ? '<p class="ack-missing">No funding of their own added by: ' + without.map(esc).join(', ') +
        ' (<a href="partnerships.html">Partnerships</a>).</p>' : '');
    return part(boxHtml + missingHtml);
  }

  // One source added or taken off, whatever else changed meanwhile (the card is followed live).
  function toggleProjectFunding(id, on){
    if (!canEdit() || !db || ackSaving) return;
    var F = firebase.firestore.FieldValue;
    ackSaving = true; ackErr = ''; render();
    projectRef().update({ fundingSources: on ? F.arrayUnion(id) : F.arrayRemove(id), updatedAt: Date.now() }).catch(function(err){
      console.error('[BOLD Lab] saving project funding sources failed', err);
      ackErr = 'Could not save \u2014 try again.';
    }).then(function(){ ackSaving = false; render(); });
  }

  // What's edited opens where its value was: its first field focused, and its Save in view.
  function showEdited(){
    var cancel = el('editCancel'), box = cancel && cancel.closest('.detail-grid dd, .talk-edit');
    if (!box) return;
    var first = box.querySelector('input:not([type=hidden]), select, textarea');
    if (first) first.focus({ preventScroll: true });
    cancel.scrollIntoView({ block: 'nearest' });
  }
  function wireAbstract(){
    // What redraws the page would lose what's being typed: not while editing.
    if (editing) Array.prototype.forEach.call(el('projectPanel').querySelectorAll('[data-edit], [data-talk], [data-talk-remove], [data-more], [data-ws], [data-setup], [data-ack-fmt], [data-ack-names], [data-person-edit], [data-person-drop], .pj-inv button, .pj-inv input, .ack-proj-check, [data-line]'), function(b){
      b.disabled = true; b.title = 'Save or cancel what you\u2019re editing first';
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-more]'), function(b){
      b.addEventListener('click', function(){ toggleSection(b.getAttribute('data-more')); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-line]'), function(b){
      b.addEventListener('click', function(){
        if (b.getAttribute('data-line') === 'accept') return acceptOneLiner(b);
        editing = 'oneLiner'; oneLinerWith = true; render();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-ack-names]'), function(btn){
      btn.addEventListener('click', function(){ ackNameStyle = btn.getAttribute('data-ack-names'); render(); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-ack-fmt]'), function(btn){
      btn.addEventListener('click', function(){ ackFormat = btn.getAttribute('data-ack-fmt'); render(); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.ack-proj-check'), function(cb){
      cb.addEventListener('change', function(){ toggleProjectFunding(cb.value, cb.checked); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-talk]'), function(btn){
      btn.addEventListener('click', function(){ editing = 'talk:' + btn.getAttribute('data-talk'); render(); showEdited(); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-talk-remove]'), function(btn){
      btn.addEventListener('click', function(){ removeTalk(btn.getAttribute('data-talk-remove')); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-ws]'), function(btn){
      btn.addEventListener('click', function(){ workspaceAction(btn.getAttribute('data-ws')); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-setup]'), function(btn){
      btn.addEventListener('click', function(){ openSetup(btn.getAttribute('data-setup')); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-edit]'), function(btn){
      btn.addEventListener('click', function(){
        if (!canEdit()) return;
        var what = btn.getAttribute('data-edit');
        if (what === 'submit') loadVenues();
        editing = what; render();
        showEdited();
      });
    });
    if (!editing) return;
    if (el('pitchTalk')) return mountPitchTalk();
    if (el('oneLinerTalk')) return mountOneLiner();
    el('editCancel').addEventListener('click', function(){ editing = false; render(); });
    if (editing === 'abstract') {
      wireAbstractPreview();
      el('abstractSave').addEventListener('click', saveAbstract);
    } else if (/^pitch/.test(editing)) {
      BoldPitchField.wire(el('pitchBoxes'));
      el('pitchSave').addEventListener('click', savePitch);
      el('pitchBoxes').querySelector('textarea').focus();
    } else if (editing === 'part') {
      wirePart();
    } else if (editing === 'keywords') {
      var errorEl = el('detailEditError');
      keywordField = wireKeywordField(card.keywords, failer(), function(){ errorEl.hidden = true; });
      el('keywordsSave').addEventListener('click', saveKeywords);
    } else if (editing === 'submit') {
      if (el('submitSave')) el('submitSave').addEventListener('click', submitToVenue);
    } else if (editing.indexOf('talk:') === 0) {
      el('talkSave').addEventListener('click', saveTalk);
      BoldPresentationUpload.wire(document.querySelector('.talk-form .pu-line'), { input: el('talkSlides'),
        args: function(){ return { project: wsKey }; }, busy: function(on){ el('talkSave').disabled = on; } });
      loadOccasions();
      // Choosing an event sets the date to its first day; a session or a talk on its
      // programme fills in more (fillFromTalk). Only fields not typed in here.
      typed = {};
      if (editing !== 'talk:new') ['talkTitle', 'talkDate', 'talkPresenter', 'talkSlides'].forEach(function(id){ typed[id] = true; });
      ['talkTitle', 'talkDate', 'talkPresenter', 'talkSlides'].forEach(function(id){
        el(id).addEventListener('input', function(){ typed[id] = true; });
      });
      el('talkOccasion').addEventListener('change', function(){
        this.setAttribute('data-value', this.value);
        el('talkSession').setAttribute('data-value', ''); el('talkTalk').setAttribute('data-value', '');
        el('talkOther').hidden = this.value !== 'other';
        var e = this.value.indexOf('event:') === 0 && (events || []).filter(function(x){ return 'event:' + x.slug === this.value; }, this)[0];
        if (e && e.startDate && !typed.talkDate) el('talkDate').value = e.startDate;
        fillSessions();
      });
      el('talkSession').addEventListener('change', function(){
        this.setAttribute('data-value', this.value); el('talkTalk').setAttribute('data-value', '');
        fillFromTalk(); fillTalks();
      });
      el('talkTalk').addEventListener('change', function(){ this.setAttribute('data-value', this.value); fillFromTalk(); });
      fillSessions();
    } else if (editing === 'repo') {
      wireRepoEntry();
      el('repoSave').addEventListener('click', saveRepo);
    } else if (editing === 'deck' || editing === 'notes' || editing === 'whiteboard') {
      el('linkSave').addEventListener('click', saveLink);
    } else if (editing === 'meeting') {
      el('meetingSave').addEventListener('click', function(){ saveMeeting(false); });
      el('pmSuggest').addEventListener('click', suggestTimes);
      el('pmSuggestions').addEventListener('click', function(e){
        var b = e.target.closest('.pm-slot'); if (!b) return;
        el('pmDay').value = b.getAttribute('data-day'); el('pmTime').value = b.getAttribute('data-time');
        Array.prototype.forEach.call(el('pmSuggestions').querySelectorAll('.pm-slot'), function(x){ x.classList.toggle('is-picked', x === b); });
      });
      if (el('meetingRemove')) el('meetingRemove').addEventListener('click', function(){ saveMeeting(true); });
    } else if (editing === 'slack') {
      channelField = wireChannelField('save', card.slackChannel || '', { id: projectId, board: boardId || null, kind: card.projectKind });
      channelField.refresh();
      el('slackSave').addEventListener('click', saveSlack);
    } else {
      el('fieldSave').addEventListener('click', saveSimple);
    }
  }

  // Writes one field of the project's document, then shows it.
  function saveField(saveBtn, patch, fail){
    if (!canEdit() || !db) { fail(NOT_EDITOR + '.'); return Promise.resolve(false); }
    saveBtn.disabled = true;
    return projectRef().update(Object.assign({ updatedAt: Date.now() }, patch)).then(function(){
      Object.assign(card, patch);
      editing = false;
      cachePut();
      // The Projects page's cached list may still have the old value.
      try { localStorage.removeItem(CACHE_KEY + me.email.toLowerCase()); } catch (e){}
      render();
      return true;
    }).catch(function(err){
      console.error('[BOLD Lab] saving the project failed', err);
      saveBtn.disabled = false;
      fail('Could not save \u2014 try again.');
      return false;
    });
  }

  function failer(){
    var errorEl = el('detailEditError');
    return function(msg){ errorEl.textContent = msg; errorEl.hidden = false; };
  }

  function completeProject(){
    var reopen = !!(ws && ws.completedAt), meeting = ws && ws.meeting;
    if (reopen && !meeting) return sendComplete(true);
    BOLD.confirmAlways(reopen
      ? { title: 'Reopen \u201c' + card.title + '\u201d?', go: 'Reopen', effects: meeting ? ['Put its meeting back on Google Calendar: Google emails its guests'] : [] }
      : { title: 'Mark \u201c' + card.title + '\u201d as completed?', go: 'Mark completed', effects: meeting ? ['Cancel its meeting on Google Calendar: Google tells everyone on it'] : [] })
      .then(function(ok){ if (ok) sendComplete(reopen); });
  }
  // What a project needs to be ongoing (2026-11-04, projectSetupMissing in project-fields.js), each with the
  // control that sets it up: shown once Mark as ongoing is pressed, and to an ongoing project missing some.
  var setupWanted = false;
  var SETUP = {
    meeting: { label: 'A weekly meeting', go: 'Set it' },
    slides: { label: 'Slides', ws: 'setUp', go: 'Make them', own: 'deck' },
    notes: { label: 'Meeting notes', ws: 'setUp', go: 'Make them', own: 'notes' }
  };
  function setupPanelHtml(){
    var miss = projectSetupMissing(ws);
    if (!ws || ws.boardId || ws.completedAt || !(setupWanted || (ws.startedAt && miss.length))) return '';
    var off = canEdit() && !wsBusy ? '' : ' disabled title="' + esc(canEdit() ? 'Loading\u2026' : NOT_EDITOR) + '"';
    if (!miss.length) return '<div class="setup-panel is-done"><p class="setup-head">All set up: it\u2019s ongoing.</p></div>';
    return '<div class="setup-panel"><p class="setup-head">' + (ws.startedAt ? 'Still to set up' : 'To be ongoing, it needs') + '</p><ul class="setup-list">' +
      ['meeting', 'slides', 'notes'].map(function(k){
        var it = SETUP[k], left = miss.indexOf(k) >= 0;
        return '<li class="' + (left ? '' : 'is-done') + '"><span class="setup-mark" aria-hidden="true">' + (left ? '\u25cb' : '\u2713') + '</span>' + it.label +
          (!left ? '' : it.ws ? ' <button class="btn-text" type="button" data-ws="' + it.ws + '"' + off + '>' + it.go + '</button> <button class="btn-text" type="button" data-setup="' + it.own + '"' + off + '>Use your own</button>'
            : ' <button class="btn-text" type="button" data-setup="' + k + '"' + off + '>' + it.go + '</button>') + '</li>';
      }).join('') + '</ul></div>';
  }
  // Opens what sets it up, on Overview.
  function openSetup(key){
    if (!canEdit()) return;
    tab = 'overview'; editing = key; render();
    showEdited();
  }
  function startProject(){
    var back = !!(ws && ws.startedAt);
    // Something missing: ask for it first; the server would refuse anyway.
    if (!back && ws && projectSetupMissing(ws).length) { setupWanted = true; render(); return; }
    wsBusy = true; render();
    callWorkspace({ action: back ? 'plan' : 'start' }).then(function(){
      wsBusy = false;
      // The Projects page's cached list still has it in its old tab.
      try { localStorage.removeItem(CACHE_KEY + me.email.toLowerCase()); } catch (e){}
      if (!editing) render();
    }).catch(function(err){
      console.error('[BOLD Lab] marking the project ' + (back ? 'planned' : 'ongoing') + ' failed', err);
      wsBusy = false; render();
      window.alert((err && err.message) || 'That didn\u2019t work \u2014 try again.');
    });
  }
  function sendComplete(reopen){
    wsBusy = true; render();
    callWorkspace({ action: reopen ? 'reopen' : 'complete' }).then(function(){
      wsBusy = false;
      // The Projects page's cached list still has it in its old tab.
      try { localStorage.removeItem(CACHE_KEY + me.email.toLowerCase()); } catch (e){}
      if (!editing) render();
    }).catch(function(err){
      console.error('[BOLD Lab] ' + (reopen ? 'reopening' : 'completing') + ' the project failed', err);
      wsBusy = false; render();
      window.alert((err && err.message) || 'That didn\u2019t work \u2014 try again.');
    });
  }

  // Deletes the project's document. Its Slack channel is left as it is.
  function removeProject(){
    if (!canRemove() || !db) return;
    if (!window.confirm('Remove "' + card.title + '"?')) return;
    var btn = el('removeProject');
    btn.disabled = true;
    projectRef().delete().then(function(){
      cacheDrop(projectId);
      try { localStorage.removeItem(CACHE_KEY + me.email.toLowerCase()); } catch (e){}
      location.href = 'projects.html#planned';
    }).catch(function(err){
      console.error('[BOLD Lab] removing the project failed', err);
      btn.disabled = false;
      window.alert('Could not remove the project \u2014 try again.');
    });
  }

  // The roster, for the author picker: loaded when editing authors, then kept like the project itself.
  var peoplePromise = null;
  // The roster, for its people's names and pages: once the team is shown.
  function needPeople(){
    if (!wsKey || peoplePromise) return;
    loadPeople().then(function(){ if (card && !editing) render(); });
  }
  function loadPeople(){
    if (peoplePromise) return peoplePromise;
    if (!state.people.length) {
      var cached = cacheGet('people');
      if (cached && cached.people) state.people = cached.people;
    }
    peoplePromise = db.collection('people').get().then(function(snap){
      var fresh = snap.docs.map(function(d){ return Object.assign({}, d.data(), { slackId: d.id }); })
        .sort(function(a, b){ return (a.name || '').localeCompare(b.name || ''); });
      state.people = fresh;
      try { localStorage.setItem(CACHE_PREFIX + 'people', JSON.stringify({ people: fresh })); } catch (e){}
    }).catch(function(err){ console.error('[BOLD Lab] loading the roster failed', err); });
    return peoplePromise;
  }

  function saveSimple(){
    var f = SIMPLE[editing], fail = failer(), v = el('fieldInput').value.trim();
    if (!v && f.required) return fail('Can\u2019t be blank.');
    if (v && f.type === 'url' && !/^https?:\/\//i.test(v)) return fail('Enter a full link, starting with https://');
    var issue = v && f.check && f.check(v);
    if (issue) return fail(issue);
    var patch = {}; patch[f.field] = v;
    saveField(el('fieldSave'), patch, fail);
  }

  function saveKeywords(){
    keywordField.addTyped();
    saveField(el('keywordsSave'), { keywords: keywordField.get().slice() }, failer());
  }

  // As on the registration form: the name gets proj- if it lacks it, the channel is
  // created (and you invited) if it doesn't exist, and only then is it saved.
  function saveSlack(){
    var fail = failer(), btn = el('slackSave'), n = normalizeProjectChannel(el('pfChannel').value, card.projectKind);
    if (n.error) return fail(n.error);
    if (card.projectKind === 'pan') {
      btn.disabled = true;
      BoldPanProjects.rename(projectId, n.name).then(function(r){
        if (r) { cacheClear(); location.reload(); }
      }).catch(function(err){ fail(err.message || 'Could not rename the Slack channel. Try again.'); })
        .finally(function(){ btn.disabled = false; });
      return;
    }
    var effects = channelField.effects(n.name);
    // A different channel: the server invites everyone on the project to it (functions/index.js inviteProjectToChannel).
    if ('#' + n.name !== (card.slackChannel || '')) effects = effects.concat(['Invite everyone on the project to #' + n.name + ' on Slack']);
    (effects.length ? BOLD.confirmAlways({ title: 'Change the Slack channel?', go: 'Save', effects: effects }) : Promise.resolve(true)).then(function(ok){
      if (ok) sendSlack(n, btn, fail);
    });
  }
  function sendSlack(n, btn, fail){
    btn.disabled = true;
    channelField.ensure(n.name).then(function(r){
      slack = { name: '#' + r.name, url: r.url || '' };
      btn.disabled = false;
      saveField(btn, { slackChannel: '#' + r.name }, fail);
    }).catch(function(err){
      console.error('[BOLD Lab] setting up the Slack channel failed', err);
      btn.disabled = false;
      channelField.refresh();
      var code = err && err.code;
      fail((code === 'functions/failed-precondition' || code === 'functions/invalid-argument') && err.message
        ? err.message
        : 'Could not set up the Slack channel \u2014 try again.');
    });
  }

  function saveAbstract(){
    var fail = failer();
    var text = el('stageAbstractText').value.trim();
    if (!text) return fail('Can\u2019t be blank.');
    if (text.length > ABSTRACT_MAX_CHARS) return fail('The abstract can be at most ' + ABSTRACT_MAX_CHARS + ' characters.');
    saveField(el('abstractSave'), { abstractText: text }, fail);
  }
  // The venue's name, for the "See project in" line; redrawn only if it changed.
  function loadVenueLabel(){
    if (!boardId || !db) return;
    db.collection('boards').doc(boardId).get().then(function(doc){
      var label = doc.exists ? (doc.data().label || boardId) : '';
      if (label === venueLabel) return;
      venueLabel = label;
      cachePut();
      if (card && !editing) render();
    }).catch(function(err){ console.error('[BOLD Lab] loading the venue failed', err); });
  }

  // Whatever is on screen stays until Firestore has answered; then the page is redrawn
  // only if the project differs (never while a field is being edited).
  function load(){
    if (!projectId) return show('No project selected.');
    if (!db) return card || show('Could not load the project.');
    loadVenueLabel();
    if (cardUnsub) cardUnsub();
    cardUnsub = projectRef().onSnapshot({ includeMetadataChanges: true }, function(doc){
      if (!doc.exists && doc.metadata.fromCache) return;   // gone only once the server says so
      if (!doc.exists) {
        cacheDrop(projectId);
        card = null;
        el('projectBody').hidden = true;
        return show('This project isn\u2019t here \u2014 it may have been removed. Find it under Projects.');
      }
      var fresh = doc.data();
      if (boardId && fresh.registrationKind === 'past_paper') {
        cacheDrop(projectId);
        location.replace('audit-board.html#board=' + encodeURIComponent(boardId) + '&card=' + encodeURIComponent(projectId));
        return;
      }
      // Readable means they may see it (the rules: Projects' View, or one of its people), whatever
      // the page's own level says (#148: someone invited to it).
      if (BOLD.allowPage) BOLD.allowPage();
      var changed = !card || JSON.stringify(fresh) !== JSON.stringify(card);
      card = fresh;
      cachePut();
      watchWorkspace();
      if (changed && !editing) render();
    }, function(err){
      console.error('[BOLD Lab] loading project failed', err);
      // Projects' Edit without View: only the projects they're on (BOLDiquette › Who can see what).
      if (err && err.code === 'permission-denied') {
        cacheDrop(projectId); card = null;
        el('projectBody').hidden = true;
        show('Only its people see this project.');
        if (/[#&]invite=/.test(location.hash)) { if (BOLD.allowPage) BOLD.allowPage(); }
        else el('detailMsg').insertAdjacentHTML('beforeend', ' <a href="projects.html">' + (BOLD.can('projects', 'edit') && (BOLD.isFullWrite() || ['internal', 'staff', 'exec'].indexOf(BOLD.myGroup()) >= 0) ? 'Join it' : 'Ask to join it') + ' from Projects</a>.');
        return;
      }
      if (!card) show('Could not load the project.');
    });
  }

  // First paint from the last visit's copy, once this visit has read their access and only if the
  // copy was saved under the same (a change of group, or of Who can see what, shows nothing early).
  BOLD.onFreshAccess(function(){ try {
    var hint = BOLD.authHint(), hit = projectId && hint && hint.e ? cacheGet(projectId) : null;
    if (hit && hit.card && hit.s === BOLD.accessSig('projects') && !card) {
      me = { email: hint.e };
      fullWrite = BOLD.isFullWrite();
      card = hit.card;
      slack = hit.slack || slack;
      venueLabel = hit.venueLabel || '';
      render();
    }
  } catch (e){} });

  // Inviting people to it (#148): its editors under People; the invited, a banner.
  if (window.BoldProjectInvite && db) BoldProjectInvite.init({ db: db, root: el('projectBody'), id: projectId, board: boardId || null,
    canEdit: function(){ return !!card && canEdit(); }, people: function(){ return state.people; }, notEditor: NOT_EDITOR,
    redraw: function(){ if (card && !editing) render(); }, onAdmitted: function(){ watchWorkspace(); }, onJoined: function(){ el('detailMsg').textContent = 'Loading…'; load(); watchWorkspace(); } });

  // Firestore reads need the signed-in user; the gate has already checked.
  BOLD.onUser(function(user){
    var was = me && me.email && me.email.toLowerCase();
    me = user;
    if (!user) {
      if (cardUnsub) { cardUnsub(); cardUnsub = null; }
      if (wsUnsub) { wsUnsub(); wsUnsub = null; wsKey = ''; }
      stopTalks();
      if (commitmentsUnsub) commitmentsUnsub();
      commitmentsUnsub = null; commitments = {}; commitmentsLoaded = false; commitmentsError = false;
      return cacheClear();
    }
    // The Edit buttons depend on who's signed in; already right if the first paint used the same person.
    if (card && !editing && was !== (user.email || '').toLowerCase()) render();
    load();
    watchWorkspace();
    if (window.BoldProjectInvite) BoldProjectInvite.banner(el('projectInviteBanner'));
  });
})();
