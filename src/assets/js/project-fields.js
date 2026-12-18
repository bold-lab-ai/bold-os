"use strict";

// The registration form's keyword and Slack-channel fields, shared with a project's
// own page (where they are edited). Plain functions over fixed ids: keywords use
// #kwEntry (filled by keywordEntryHtml), #pfKeyword, #kwAdd, #kwList, #kwSuggest;
// the channel uses #pfChannel and #channelStatus (channelEntryHtml). Needs
// card-model.js (normalizeKeyword, KEYWORDS_MAX, normalizeProjectChannel) and BOLD.

function keywordEntryHtml(){
  return '<div class="kw-entry">' +
      '<input type="text" id="pfKeyword" maxlength="40" autocomplete="off" placeholder="Add a keyword" role="combobox" aria-expanded="false" aria-controls="kwSuggest" aria-autocomplete="list">' +
      '<button class="btn kw-add" type="button" id="kwAdd" aria-label="Add keyword">+</button>' +
      '<ul class="kw-suggest" id="kwSuggest" role="listbox" hidden></ul>' +
    '</div>' +
    '<ul class="kw-list" id="kwList"></ul>' +
    '<div class="field-hint">Type a keyword and press Enter or +. Existing keywords are suggested as you type.</div>' +
    '<details class="kw-browser">' +
      '<summary>Browse existing keywords</summary>' +
      '<label for="kwFilter">Filter keywords</label>' +
      '<input type="search" id="kwFilter" autocomplete="off" placeholder="Search existing keywords" aria-controls="kwChoices">' +
      '<p class="kw-browser-status" id="kwStatus" role="status"></p>' +
      '<button class="btn-text" type="button" id="kwRetry" hidden>Try again</button>' +
      '<ul class="kw-choices" id="kwChoices"></ul>' +
    '</details>';
}

// Type, +, suggestions from the keywords already in use. `initial` is the current list;
// showError(msg) / clearError() report to the page. Returns { get(), addTyped() }.
function wireKeywordField(initial, showError, clearError){
  var el = function(id){ return document.getElementById(id); };
  var kwInput = el('pfKeyword'), kwList = el('kwList'), kwSuggest = el('kwSuggest');
  var keywords = (initial || []).slice();   // chosen
  var known = [];      // [{ name, count }] already used on other projects
  var kwActive = -1;
  var kwFilter = el('kwFilter'), kwChoices = el('kwChoices'), kwStatus = el('kwStatus'), kwRetry = el('kwRetry');
  var loading = false, loadFailed = false, statusTimer = null;

  function loadKeywords(){
    loading = true; loadFailed = false; renderBrowser();
    Promise.resolve().then(function(){
      return firebase.app().functions('europe-west2').httpsCallable('getProjectKeywords')();
    }).then(function(r){
      known = (r.data && r.data.keywords) || [];
      loading = false; renderBrowser();
      if (document.activeElement === kwInput) showSuggest();
    }).catch(function(err){
      console.error('[BOLD Lab] loading keywords failed', err);
      loading = false; loadFailed = true; renderBrowser();
    });
  }

  // Keep the controls mounted while selecting, so keyboard focus and scroll stay put.
  // `later`: while the filter is being typed in, the status (read out by screen readers)
  // waits until typing pauses, so it isn't announced on every keystroke.
  function syncBrowserSelection(later){
    Array.prototype.forEach.call(kwChoices.children, function(li){
      var input = li.firstChild.firstChild;
      input.checked = keywords.indexOf(input.value) !== -1;
      input.disabled = !input.checked && keywords.length >= KEYWORDS_MAX;
      li.firstChild.title = input.disabled ? 'At most ' + KEYWORDS_MAX + ' keywords. Remove one to choose another.' : '';
    });
    var message;
    if (loading) message = 'Loading keywords…';
    else if (loadFailed) message = 'Couldn’t load existing keywords. You can still type your own.';
    else if (!known.length) message = 'No keywords yet. Add the first above.';
    else if (!kwChoices.children.length) message = 'No matching keywords.';
    else message = kwChoices.children.length + ' of ' + known.length + ' keywords · ' + keywords.length + ' of ' + KEYWORDS_MAX + ' selected.';
    if (!loading && !loadFailed && keywords.length >= KEYWORDS_MAX) message += ' Remove one to choose another.';
    clearTimeout(statusTimer);
    if (later) statusTimer = setTimeout(function(){ kwStatus.textContent = message; }, 600);
    else kwStatus.textContent = message;
  }

  function renderBrowser(later){
    kwChoices.innerHTML = '';
    kwRetry.hidden = !loadFailed;
    if (!loading && !loadFailed) {
      var query = kwFilter.value.trim().toLowerCase().replace(/\s+/g, ' ');
      known.filter(function(k){ return k.name.indexOf(query) !== -1; }).forEach(function(k){
        var li = document.createElement('li');
        var label = document.createElement('label'); label.className = 'kw-choice';
        var input = document.createElement('input'); input.type = 'checkbox'; input.value = k.name;
        var name = document.createElement('span'); name.className = 'kw-choice-name'; name.textContent = k.name;
        var count = document.createElement('span'); count.className = 'kw-choice-count';
        count.textContent = k.count + (k.count === 1 ? ' project' : ' projects');
        input.addEventListener('change', function(){
          if (input.checked && keywords.indexOf(k.name) === -1) {
            if (keywords.length >= KEYWORDS_MAX) { syncBrowserSelection(); return showError('At most ' + KEYWORDS_MAX + ' keywords.'); }
            keywords.push(k.name);
          } else if (!input.checked) keywords = keywords.filter(function(item){ return item !== k.name; });
          clearError(); renderKeywords();
        });
        label.appendChild(input); label.appendChild(name); label.appendChild(count);
        li.appendChild(label); kwChoices.appendChild(li);
      });
    }
    syncBrowserSelection(later);
  }

  function renderKeywords(){
    kwList.innerHTML = '';
    keywords.forEach(function(k){
      var li = document.createElement('li'); li.className = 'kw-chip';
      li.appendChild(document.createTextNode(k));
      var x = document.createElement('button'); x.type = 'button'; x.textContent = '×'; x.setAttribute('aria-label', 'Remove ' + k);
      x.addEventListener('click', function(){ keywords = keywords.filter(function(o){ return o !== k; }); clearError(); renderKeywords(); });
      li.appendChild(x); kwList.appendChild(li);
    });
    syncBrowserSelection();
  }
  function hideSuggest(){ kwSuggest.hidden = true; kwInput.setAttribute('aria-expanded', 'false'); kwActive = -1; }
  function addKeyword(raw){
    var k = normalizeKeyword(raw);
    kwInput.value = ''; hideSuggest();
    if (!k || keywords.indexOf(k) !== -1) return;
    if (keywords.length >= KEYWORDS_MAX) return showError('At most ' + KEYWORDS_MAX + ' keywords.');
    clearError();
    keywords.push(k); renderKeywords();
  }
  function showSuggest(){
    var q = normalizeKeyword(kwInput.value);
    var matches = q ? known.filter(function(k){ return k.name.indexOf(q) !== -1 && keywords.indexOf(k.name) === -1; }).slice(0, 6) : [];
    kwSuggest.innerHTML = ''; kwActive = -1;
    if (!matches.length) return hideSuggest();
    matches.forEach(function(m){
      var li = document.createElement('li'); li.setAttribute('role', 'option');
      var name = document.createElement('span'); name.textContent = m.name;
      var n = document.createElement('span'); n.className = 'n'; n.textContent = m.count;
      li.appendChild(name); li.appendChild(n);
      li.addEventListener('mousedown', function(e){ e.preventDefault(); addKeyword(m.name); kwInput.focus(); });
      kwSuggest.appendChild(li);
    });
    kwSuggest.hidden = false; kwInput.setAttribute('aria-expanded', 'true');
  }
  function moveActive(d){
    var items = kwSuggest.children;
    if (kwSuggest.hidden || !items.length) return;
    kwActive = (kwActive + d + items.length) % items.length;
    Array.prototype.forEach.call(items, function(li, i){ li.classList.toggle('active', i === kwActive); });
  }
  kwInput.addEventListener('input', showSuggest);
  kwInput.addEventListener('blur', hideSuggest);
  kwInput.addEventListener('keydown', function(e){
    if (e.key === 'ArrowDown') { moveActive(1); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { moveActive(-1); e.preventDefault(); }
    else if (e.key === 'Escape') hideSuggest();
    else if (e.key === 'Enter') {
      e.preventDefault(); // never submits the form
      addKeyword(kwActive >= 0 ? kwSuggest.children[kwActive].firstChild.textContent : kwInput.value);
    }
  });
  el('kwAdd').addEventListener('click', function(){ addKeyword(kwInput.value); kwInput.focus(); });
  kwFilter.addEventListener('input', function(){ renderBrowser(true); });
  kwFilter.addEventListener('keydown', function(e){ if (e.key === 'Enter') e.preventDefault(); });
  // Focus moves to the filter first: the button hides itself while loading.
  kwRetry.addEventListener('click', function(){ kwFilter.focus(); loadKeywords(); });
  renderKeywords();
  loadKeywords();

  return {
    get: function(){ return keywords; },
    set: function(list){ keywords = (list || []).map(normalizeKeyword).filter(function(k, i, all){ return k && all.indexOf(k) === i; }).slice(0, KEYWORDS_MAX); renderKeywords(); },
    addTyped: function(){ if (kwInput.value.trim()) addKeyword(kwInput.value); } // typed but not yet added
  };
}

function channelEntryHtml(value, kind){
  var prefix = kind === 'pan' ? 'pan-' : 'proj-';
  return '<input type="text" id="pfChannel" maxlength="81" placeholder="#' + prefix + 'name" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="channelRules channelStatus" value="' + BOLD.escapeHtml(value || '') + '">' +
    '<div class="field-hint" id="channelRules">Project channels start with <b>' + prefix + '</b> (added if missing). If the channel doesn&rsquo;t exist, it&rsquo;s created (private) and you&rsquo;re invited.</div>' +
    '<ul class="channel-status" id="channelStatus" aria-live="polite"></ul>';
}

// Says what will happen to the typed name in Slack, live: what it's saved as, whether
// the channel exists. ensure(name) does it for real (creates it if needed, invites you)
// and resolves with the projectChannel result; refresh() redraws the live status.
// With `from` (a project's page changing its channel, `project`: { id, board }), a
// new name that doesn't exist renames the old channel in Slack instead.
function wireChannelField(verb, from, project){
  verb = verb || 'submit';
  var kind = project && project.kind, prefix = kind === 'pan' ? 'pan-' : 'proj-';
  var channelInput = document.getElementById('pfChannel'), statusBox = document.getElementById('channelStatus');
  var callChannel = null;
  try {
    var httpsCallable = firebase.app().functions('europe-west2').httpsCallable('projectChannel');
    callChannel = function(name, mode){
      var args = { name: name, mode: mode };
      if (mode === 'rename') { args.from = from; args.project = project; }
      return httpsCallable(args).then(function(r){ return r.data; });
    };
  } catch (e){}

  function statusLine(cls, text){
    var li = document.createElement('li');
    li.className = cls; li.textContent = text;
    return li;
  }
  function renderStatus(lines){
    statusBox.innerHTML = '';
    lines.forEach(function(l){ statusBox.appendChild(statusLine(l[0], l[1])); });
  }

  // What the typed name becomes, and what happens to it in Slack.
  var checkSeq = 0, checkTimer = null, checked = {};
  function updateChannelStatus(){
    clearTimeout(checkTimer);
    var seq = ++checkSeq;
    if (!channelInput.value.trim()) return renderStatus([]);
    var n = normalizeProjectChannel(channelInput.value, kind);
    if (n.error) return renderStatus([['warn', n.error]]);
    var name = '#' + n.name;
    var lines = [n.prefixed
      ? ['', 'Will be saved as ' + name + ' — project channels start with ' + prefix + '.']
      : ['ok', 'Starts with ' + prefix + ' — no change.']];
    renderStatus(lines.concat([['pending', 'Checking Slack…']]));
    checkTimer = setTimeout(function(){
      if (!callChannel) return renderStatus(lines);
      callChannel(n.name, 'check').then(function(r){
        checked[n.name] = !!r.exists;
        if (seq !== checkSeq) return;
        var old = from && normalizeProjectChannel(from, kind);
        renderStatus(lines.concat([r.exists
          ? ['ok', name + ' already exists — nothing to do.']
          : old && !old.error && old.name !== n.name ? ['new', '#' + old.name + ' will be renamed ' + name + ' in Slack: same channel, same people.']
          // Not found means it doesn't exist, or it's a private channel the bot isn't in
          // (that's caught on save as name taken, and left alone) — say both.
          : ['new', name + ' wasn’t found. If it doesn’t exist, it will be created as a private channel and you’ll be invited when you submit. If it’s an existing private channel, invite ' + (r.bot || 'the BOLD Slack app') + ' to it so the project page can link to it.']]));
      }).catch(function(err){
        if (seq !== checkSeq) return;
        console.error('[BOLD Lab] channel check failed', err);
        renderStatus(lines.concat([['warn', 'Couldn’t check Slack — the channel is set up when you ' + verb + '.']]));
      });
    }, 500);
  }
  channelInput.addEventListener('input', updateChannelStatus);
  // Leaving the field shows the name as it will be stored.
  channelInput.addEventListener('blur', function(){
    var n = normalizeProjectChannel(channelInput.value, kind);
    if (!n.error && channelInput.value.trim() && channelInput.value.trim() !== '#' + n.name){
      channelInput.value = '#' + n.name;
      updateChannelStatus();
    }
  });

  return {
    refresh: updateChannelStatus,
    // What saving `name` does in Slack, for BOLD.confirmAction: nothing for a channel
    // that exists; else the old one renamed, or a new private one made.
    effects: function(name){
      if (checked[name]) return [];
      var old = from && normalizeProjectChannel(from, kind), sure = checked[name] === false ? '' : ' (if it doesn’t exist yet)';
      if (old && !old.error && old.name === name) return [];
      return old && !old.error ? ['Rename #' + old.name + ' to #' + name + ' in Slack' + sure + ': same channel, same people']
        : ['Create the private Slack channel #' + name + sure + ' and invite you'];
    },
    ensure: function(name){
      // Set up the Slack channel first (creates and invites if it doesn't exist),
      // so a project is never saved against a channel that couldn't be made.
      renderStatus([['pending', 'Setting up #' + name + '…']]);
      return callChannel ? callChannel(name, from ? 'rename' : 'ensure') : Promise.reject(new Error('functions unavailable'));
    }
  };
}

// The project's recurring meeting (projectWorkspace in functions/index.js): weekday,
// time in London, length, how often and until when (optional: the last day it may fall
// on), and its link (optional: an existing Meet, Zoom or Teams link instead of a new
// Google Meet; the invitation still comes from BOLD.OS, with that link). Fixed ids
// #pmDay, #pmTime, #pmMinutes, #pmEvery, #pmUntil, #pmLink.
var MEETING_DAYS = [['MO', 'Monday'], ['TU', 'Tuesday'], ['WE', 'Wednesday'], ['TH', 'Thursday'], ['FR', 'Friday'], ['SA', 'Saturday'], ['SU', 'Sunday']];
var MEETING_MINUTES = [30, 45, 60, 90, 120];

function meetingEntryHtml(m){
  m = m || { day: 'MO', time: '', minutes: 60, every: 1 };
  var opt = function(v, label, cur){ return '<option value="' + v + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + label + '</option>'; };
  return '<div class="meeting-entry">' +
      '<select id="pmDay" aria-label="Day">' + MEETING_DAYS.map(function(d){ return opt(d[0], d[1] + 's', m.day); }).join('') + '</select>' +
      '<input type="time" id="pmTime" step="900" aria-label="Time (London time)" value="' + BOLD.escapeHtml(m.time || '') + '">' +
      // Whoever isn't on London's clock is told the day and time they choose are London's.
      (meetingAway() ? '<span class="meeting-zone">London time</span>' : '') +
      '<select id="pmMinutes" aria-label="Length">' + MEETING_MINUTES.map(function(n){ return opt(n, n < 60 ? n + ' min' : (n / 60) + ' h', m.minutes); }).join('') + '</select>' +
      '<select id="pmEvery" aria-label="How often">' + [1, 2, 3, 4].map(function(n){ return opt(n, n === 1 ? 'Every week' : 'Every ' + n + ' weeks', m.every); }).join('') + '</select>' +
      '<label class="meeting-until">Until (optional) <input type="date" id="pmUntil" aria-label="Until (leave empty for no end)" value="' + BOLD.escapeHtml(m.until || '') + '"></label>' +
      '<label class="meeting-link">Own link (optional) <input type="url" id="pmLink" maxlength="500" placeholder="Empty: a new Google Meet" aria-label="Your own meeting link (leave empty for a new Google Meet)" value="' + BOLD.escapeHtml(m.link || '') + '"></label>' +
    '</div>' + BOLD.linkNote();
}

// → { day, time, minutes, every, until?, link? } or { error }.
function readMeetingEntry(){
  var v = function(id){ return document.getElementById(id).value; };
  if (!/^\d\d:\d\d$/.test(v('pmTime'))) return { error: 'Choose a time for the meeting.' };
  var m = { day: v('pmDay'), time: v('pmTime'), minutes: Number(v('pmMinutes')), every: Number(v('pmEvery')) };
  if (v('pmUntil')) m.until = v('pmUntil');
  var link = v('pmLink').trim();
  if (link && !/^https:\/\/[^\s"<>]+$/.test(link)) return { error: 'Give a meeting link starting with https://' };
  if (link) m.link = link;
  return m;
}

// "Mondays, 14:00–15:00, every 2 weeks, until 18 Dec 2026": in London time, as it's entered and kept.
function meetingText(m){
  var day = MEETING_DAYS.filter(function(d){ return d[0] === m.day; })[0];
  var start = m.time.split(':').map(Number), endMin = start[0] * 60 + start[1] + m.minutes;
  var pad = function(n){ return (n < 10 ? '0' : '') + n; };
  var end = pad(Math.floor(endMin / 60) % 24) + ':' + pad(endMin % 60);
  return (day ? day[1] + 's' : m.day) + ', ' + m.time + '\u2013' + end + meetingRepeats(m);
}
// ", every 2 weeks, until 18 Dec 2026" (its end date is London's).
function meetingRepeats(m){
  var u = /^(\d{4})-(\d{2})-(\d{2})$/.exec(m.until || '');
  var until = u ? ', until ' + Number(u[3]) + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][u[2] - 1] + ' ' + u[1] : '';
  return (m.every > 1 ? ', every ' + m.every + ' weeks' : '') + until;
}
// Whether the reader's clock (their Slack profile's timezone, BOLD.timeZone) reads another time than London's now.
function meetingAway(){
  var L = typeof BoldLocalTime !== 'undefined' ? BoldLocalTime : null;
  if (!L || typeof BOLD === 'undefined' || !BOLD.timeZone || BOLD.timeZone() === L.LONDON) return false;
  var now = Date.now();
  return L.at(BOLD.timeZone(), now).time !== L.at(L.LONDON, now).time;
}
// What a form asks to confirm: meetingText, saying it's London's to whoever isn't on London's clock.
function meetingTextLondon(m){ return meetingText(m) + (meetingAway() ? ', London time' : ''); }
// The meeting where it's read, for whoever's Slack timezone isn't London's (BOLD.timeZone, local-time.js):
// "Mondays, 09:00–10:00 your time (14:00 London), every 2 weeks", with London's day too when theirs is another.
// Where the clocks read the same, meetingText's, followed by `note` (" · London time") if given.
// What a form asks to confirm stays meetingText: meetings are entered in London time.
function meetingTextLocal(m, note){
  var L = typeof BoldLocalTime !== 'undefined' ? BoldLocalTime : null;
  var x = L && typeof BOLD !== 'undefined' && BOLD.timeZone ? L.meetingIn(m, BOLD.timeZone(), Date.now()) : null;
  if (!x || !x.differs) return meetingText(m) + (note || '');
  var name = function(code){ var d = MEETING_DAYS.filter(function(y){ return y[0] === code; })[0]; return d ? d[1] + 's' : code; };
  return name(x.day) + ', ' + x.time + '\u2013' + x.end + ' your time (' + (x.day !== m.day ? name(m.day) + ' ' : '') + m.time + ' London)' + meetingRepeats(m);
}

// How the meeting is joined: its own link, or the Google Meet BOLD.OS made.
function meetLabel(m){ return m && m.link ? 'Own link' : 'Google Meet'; }
function meetVia(m){ return m && m.link ? 'with your own link' : 'with a Meet link'; }

// The project's GitHub repository (projectWorkspace in functions/index.js): made from
// one of bold-lab-ai's template repositories, never empty: the template has the
// project-tracking tools the QA audit checks; or one the lab already has, linked.
// Fixed ids #prMode, #prExisting, #prHint.
// optional: a "No repository" choice too (the register form; readRepoEntry then gives null).
function repoEntryHtml(optional){
  return '<select id="prMode" aria-label="Repository">' +
      '<option value="" id="prLoading">Loading templates\u2026</option>' +
      '<option value="=existing">Link an existing repository</option>' +
      '<option value="=link">Link any GitHub repository</option>' +
      (optional ? '<option value="=none">No repository</option>' : '') +
    '</select>' +
    '<input type="text" id="prExisting" maxlength="200" placeholder="bold-lab-ai/\u2026 or its GitHub address" aria-label="Existing repository" hidden>' +
    '<div class="field-hint" id="prHint"></div>';
}

// Lists the templates, the first chosen, with the chosen one's description.
function wireRepoEntry(){
  var mode = document.getElementById('prMode'), hint = document.getElementById('prHint'), existing = document.getElementById('prExisting');
  var templates = [];
  function update(){
    var linking = mode.value === '=existing', other = mode.value === '=link';
    existing.hidden = !linking && !other;
    existing.placeholder = other ? 'https://github.com/owner/name' : 'bold-lab-ai/\u2026 or its GitHub address';
    var t = templates.filter(function(x){ return x.name === mode.value; })[0];
    hint.textContent = other ? 'Anywhere on GitHub. It\u2019s only linked: BOLD.OS doesn\u2019t give anyone access to it.' : linking ? 'One in bold-lab-ai. The project\u2019s people with GitHub get write access to it.' : mode.value === '=none' ? 'You can add one later, from the project\u2019s page.' : t ? (t.description || '') : '';
  }
  mode.addEventListener('change', update);
  try {
    firebase.app().functions('europe-west2').httpsCallable('projectWorkspace')({ action: 'templates' }).then(function(r){
      templates = (r.data && r.data.templates) || [];
      var loading = document.getElementById('prLoading');
      if (!loading) return;   // the form was closed meanwhile
      if (!templates.length) { loading.textContent = 'No templates yet \u2014 ask an admin'; return; }
      var linking = mode.value === '=existing', other = mode.value === '=link', none = mode.value === '=none';
      loading.remove();
      templates.slice().reverse().forEach(function(t){
        var o = document.createElement('option');
        o.value = t.name; o.textContent = 'From the template ' + t.name;
        mode.insertBefore(o, mode.firstChild);
      });
      mode.value = linking ? '=existing' : other ? '=link' : none ? '=none' : templates[0].name;
      update();
    }).catch(function(err){
      console.error('[BOLD Lab] loading the repository templates failed', err);
      var waiting = document.getElementById('prLoading');
      if (waiting) waiting.textContent = 'Templates couldn\u2019t load \u2014 reload to try again';
    });
  } catch (e){}
}

// → { mode: 'template', template }, { mode: 'existing', name }, { mode: 'link', url }, null (No repository) or { error }.
function readRepoEntry(){
  var t = document.getElementById('prMode').value;
  if (t === '=none') return null;
  if (t === '=link') {
    var u = document.getElementById('prExisting').value.trim();
    return /^https:\/\/github\.com\/[^\/\s]+\/[^\/\s]+/.test(u) ? { mode: 'link', url: u } : { error: 'Give the repository\u2019s GitHub address, as https://github.com/owner/name.' };
  }
  if (t === '=existing') {
    var n = document.getElementById('prExisting').value.trim();
    return n ? { mode: 'existing', name: n } : { error: 'Give the repository: its name in bold-lab-ai, or its GitHub address.' };
  }
  return t ? { mode: 'template', template: t } : { error: 'The repository templates haven\u2019t loaded \u2014 reload, or check back shortly.' };
}

// What a project still needs to be ongoing (2026-11-04): a weekly meeting, slides and notes (BOLD.OS's or
// its own links); a GitHub repository isn't required. The same as setupMissing in
// functions/index.js (tests/project-setup.test.cjs checks they agree).
function projectSetupMissing(ws){
  ws = ws || {};
  return [['meeting', !!ws.meeting], ['slides', !!(ws.deckId || ws.deckUrl || ws.ownDeckUrl)], ['notes', !!(ws.notesId || ws.notesUrl || ws.ownNotesUrl)]]
    .filter(function(x){ return !x[1]; }).map(function(x){ return x[0]; });
}
