// + Add meeting on the Calendar (2026-11-30): /meeting in Slack, from BOLD.OS. A meeting with everyone in one
// of your Slack channels (its members with a BOLD.OS account), once or every 1–4 weeks, invited from the lab's
// Google account with a new Google Meet unless a link is given. The same check, queue and event as /meeting
// (functions/slack-meeting.js; the `meeting` callable in functions/index.js; onOneOffMeeting makes it), so
// both do the same thing. Sending asks first (it reaches the whole channel). calendar.html#add-meeting opens it.
(function(){
  var esc = BOLD.escapeHtml;
  var LENGTHS = [15, 30, 45, 60, 90, 120, 180];
  var REPEATS = [[0, 'Once'], [1, 'Every week'], [2, 'Every 2 weeks'], [3, 'Every 3 weeks'], [4, 'Every 4 weeks']];
  function call(d){ return firebase.app().functions('europe-west2').httpsCallable('meeting')(d).then(function(r){ return r.data; }); }
  function lenText(m){ return m < 60 ? m + ' minutes' : m === 60 ? '1 hour' : m % 60 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min' : (m / 60) + ' hours'; }
  // The next whole hour at least 30 minutes away, in London: { date: 'YYYY-MM-DD', time: 'HH:MM' }.
  function nextSlot(){
    var h = 3600000, now = Date.now(), t = Math.ceil(now / h) * h;
    if (t - now < 30 * 60000) t += h;
    var f = function(o){ return new Intl.DateTimeFormat('en-CA', Object.assign({ timeZone: 'Europe/London' }, o)).format(new Date(t)); };
    return { date: f({ year: 'numeric', month: '2-digit', day: '2-digit' }), time: f({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) };
  }
  function namesText(names){ return names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : (names[0] || ''); }
  function errText(err){ return (err && err.message) || 'Something went wrong — try again.'; }

  function formHtml(){
    var at = nextSlot();
    return '<p class="event-form-head">Set up a meeting</p>' +
      '<p class="event-form-hint">With everyone in one of your Slack channels, as /meeting in Slack: the invitations come from the lab’s Google account.</p>' +
      '<label>Channel<select name="channel" required><option value="">Loading your channels…</option></select></label>' +
      '<p class="event-form-hint ma-who" role="status"></p>' +
      '<label>Title<input name="title" maxlength="200" required></label>' +
      '<div class="ev-row"><label>Date<input type="date" name="date" required value="' + at.date + '"></label>' +
        '<label>Time (London)<input type="time" name="time" step="300" required value="' + at.time + '"></label></div>' +
      '<div class="ev-row"><label>How long<select name="minutes">' + LENGTHS.map(function(m){ return '<option value="' + m + '"' + (m === 60 ? ' selected' : '') + '>' + lenText(m) + '</option>'; }).join('') + '</select></label>' +
        '<label>Repeats<select name="every">' + REPEATS.map(function(x){ return '<option value="' + x[0] + '">' + x[1] + '</option>'; }).join('') + '</select></label></div>' +
      '<label>Description (optional)<textarea name="notes" rows="3" maxlength="3000" class="no-tags" placeholder="What it’s about, an agenda"></textarea></label>' +
      '<label>Meeting link (optional)<input name="link" type="url" maxlength="500" spellcheck="false" placeholder="https://… (empty: a new Google Meet)"></label>' +
      '<p class="ev-error" role="alert" hidden></p>' +
      '<div class="event-form-actions"><button type="submit" class="ev-save">Send the invites</button><button type="button" class="ma-cancel">Cancel</button></div>';
  }

  // button: the toggle (aria-controls the panel); panel: an empty <form class="event-form">.
  function mount(button, panel){
    var loaded = false, who = null, autoTitle = '', seq = 0;
    var f = function(name){ return panel.elements[name]; };
    var whoLine = function(){ return panel.querySelector('.ma-who'); };
    var error = function(text){ var e = panel.querySelector('.ev-error'); e.textContent = text || ''; e.hidden = !text; };
    function reset(){ panel.innerHTML = formHtml(); loaded = false; who = null; autoTitle = ''; }
    function show(open){
      panel.hidden = !open; button.setAttribute('aria-expanded', String(open));
      if (!open) return;
      if (!panel.elements.channel) reset();
      if (!loaded) loadChannels();
      f('channel').focus();
    }
    function loadChannels(){
      loaded = true;
      call({ action: 'channels' }).then(function(r){
        var chans = r.channels || [];
        f('channel').innerHTML = '<option value="">' + (chans.length ? 'Choose a channel' : 'None: BOLD OS can’t see any channel you’re in') + '</option>' +
          chans.map(function(c){ return '<option value="' + esc(c.id) + '">' + (c.private ? '🔒 ' : '#') + esc(c.name) + '</option>'; }).join('');
      }).catch(function(err){ loaded = false; f('channel').innerHTML = '<option value="">Couldn’t load your channels</option>'; error(errText(err)); });
    }
    function pickChannel(){
      var id = f('channel').value, mine = ++seq;
      who = null; error('');
      whoLine().textContent = id ? 'Looking at who’s in it…' : '';
      if (!id) return;
      call({ action: 'invitees', channel: id }).then(function(r){
        if (mine !== seq) return;
        who = r;
        var n = r.names.length;
        whoLine().textContent = 'Invites the ' + (n === 1 ? 'one person' : n + ' people') + ' in #' + r.channel.name + ': ' + namesText(r.names) + '.' +
          (r.others ? ' ' + r.others + (r.others === 1 ? ' member with no BOLD.OS account (a bot, or someone from outside BOLD) isn’t' : ' members with no BOLD.OS account (bots, or people from outside BOLD) aren’t') + ' invited.' : '');
        var t = f('title');
        if (!t.value.trim() || t.value === autoTitle) { autoTitle = r.channel.name + ' meeting'; t.value = autoTitle; }
      }).catch(function(err){ if (mine === seq) { whoLine().textContent = ''; error(errText(err)); } });
    }
    function send(e){
      e.preventDefault();
      error('');
      if (!who) return error(f('channel').value ? 'Wait a moment: still checking who’s in the channel.' : 'Choose a channel.');
      var d = { action: 'add', channel: who.channel.id, title: f('title').value.trim(), date: f('date').value, time: f('time').value,
        minutes: +f('minutes').value, every: +f('every').value, notes: f('notes').value.trim(), link: f('link').value.trim() };
      if (!d.title) return error('Give it a title.');
      var n = who.names.length, every = REPEATS.filter(function(x){ return x[0] === d.every; })[0][1].toLowerCase();
      BOLD.confirmAlways({ title: 'Send the invites?', go: 'Send the invites', effects: [
        'Have Google Calendar invite the ' + (n === 1 ? 'one person' : n + ' people') + ' in #' + who.channel.name + ' from the lab’s Google account (' + every + '): ' + namesText(who.names),
        d.link ? 'Use your link to meet' : 'Make a Google Meet for it, open to anyone with its link',
        'Let any guest change or cancel it in Google Calendar'] }).then(function(ok){
        if (!ok) return;
        var btn = panel.querySelector('.ev-save');
        btn.disabled = true; btn.textContent = 'Sending…';
        call(d).then(function(r){
          reset(); loadChannels();
          whoLine().textContent = '✓ ' + d.title + ', ' + r.when + ': the invitations are on their way to ' + (r.invites === 1 ? 'one person' : r.invites + ' people') +
            '. It shows here once Google has made it, and Slack tells you its link.';
        }).catch(function(err){ btn.disabled = false; btn.textContent = 'Send the invites'; error(errText(err)); });
      });
    }
    button.addEventListener('click', function(){ show(panel.hidden); });
    panel.addEventListener('change', function(e){ if (e.target.name === 'channel') pickChannel(); });
    panel.addEventListener('submit', send);
    panel.addEventListener('click', function(e){ if (e.target.closest('.ma-cancel')) { reset(); show(false); button.focus(); } });
    BOLD.onUser(function(user){ if (user && BOLD.takeLinkAction('add-meeting')) show(true); });
  }
  window.BoldMeetingForm = { mount: mount };
})();
