// Projects' own (functions/collections.js): every project, wherever it lives, from getAllProjects (functions/index.js), by its status;
// what a row says; and joining, asking to join or leaving one from it (project-join.js). What was read is kept in this
// browser for 15 minutes, for this person under the access they had (a change of group, or of Who can do what, drops it).
(function(){
  var esc = BOLD.escapeHtml, KEEP = 15 * 60 * 1000, PREFIX = 'boldProjects:', VIEW = PREFIX + 'view', GROUPS = ['proposed', 'planned', 'ongoing', 'submission', 'completed'];
  function q(s){ return encodeURIComponent(s); }
  function fn(name, data){ return firebase.app().functions('europe-west2').httpsCallable(name)(data); }

  // ---------- what's kept ----------
  function kept(key){ try { var h = JSON.parse(localStorage.getItem(PREFIX + key) || 'null'); return h && h.s === BOLD.accessSig('projects') ? h : null; } catch (e){ return null; } }
  function keep(key, data){ try { localStorage.setItem(PREFIX + key, JSON.stringify({ t: Date.now(), d: data, s: BOLD.accessSig('projects') })); } catch (e){} }
  function forget(){ try { Object.keys(localStorage).forEach(function(k){ if (k.indexOf(PREFIX) === 0 && k !== VIEW) localStorage.removeItem(k); }); } catch (e){} }
  // One kept by an older page lacks what rows need now: read again.
  function whole(d){ return d.v >= 5 && GROUPS.slice(1).every(function(g){ return Array.isArray(d[g]) && d[g].every(function(p){ return (p.titleOnly || Array.isArray(p.authors)) && p.pid; }); }); }

  // ---------- its rows ----------
  var names = {}, byPid = {}, me = '';
  // Who a project counts under in the author filter: its authors, and whoever registered it.
  function people(p){
    var out = [];
    (p.authors || []).concat(p.ownerEmail || p.owner ? [{ name: p.owner, email: p.ownerEmail }] : []).forEach(function(a){
      var key = String(a.email || a.name || '').toLowerCase();
      if (key && out.indexOf(key) < 0) { out.push(key); names[key] = a.name || a.email; }
    });
    return out;
  }
  function docs(data){
    byPid = {};
    return [].concat.apply([], GROUPS.map(function(g){ return (data[g] || []).map(function(p){
      byPid[p.pid] = p;
      return Object.assign({}, p, { tab: g, level: BoldResearch.levelOf(p), people: people(p), says: p.summary || p.abstract || '' });
    }); }));
  }
  function link(text, href){ return '<a href="' + esc(href) + '"' + (/^http/.test(href) ? ' target="_blank" rel="noopener"' : '') + '>' + esc(text) + '</a>'; }
  function address(p){ return 'project.html#id=' + q(p.projectId || p.cardId) + (p.boardId ? '&board=' + q(p.boardId) : ''); }

  // ---------- joining and leaving: what's under way on a row, kept as it's drawn again ----------
  var doing = {}, said = {};
  function join(b, row, redraw){
    var p = byPid[row.data.pid], st = BoldProjectJoin.joinState(p), id = p.projectId || p.cardId, name = p.title || 'this project';
    function go(label, call, done, failed){
      doing[p.pid] = label; said[p.pid] = ''; redraw();
      call().then(function(r){ delete doing[p.pid]; forget(); said[p.pid] = done((r && r.data) || {}) || ''; redraw(); }, function(err){
        console.error('[BOLD Projects] ' + label + ' failed', err);
        delete doing[p.pid]; said[p.pid] = esc(failed(err)); redraw();
      });
    }
    // An invitation to answer: on its page. Below Projects' View and Edit: ask its lead.
    if (st.invite) { location.href = address(p) + '&invite=' + q(st.invite); return; }
    if (st.talk) {
      var mine = BOLD.authHint() || {}, first = String(st.talk.name || '').split(' ')[0] || 'there';
      BOLD.slackMessage({ title: 'Talk to ' + (st.talk.name || 'the lead'), to: st.talk,
        note: 'Tell them who you are and how you’d like to help with “' + name + '”. If it fits, they add you to it.',
        text: 'Hi ' + first + '! I’m ' + (mine.n || 'new to BOLD') + '. I saw “' + (p.title || 'your project') + '” on BOLD.OS and I’d love to hear more about it, and whether I could help with it. Would you have time for a quick chat?' });
      return;
    }
    if (st.leave) {
      BOLD.confirmAlways(BoldProjectJoin.leaveConfirm(p.title, st.author)).then(function(ok){
        if (ok) go('Leaving…', function(){ return fn('projectWorkspace', { action: 'leave', id: id, board: p.boardId || null }); }, function(){ p.joined = false; p.via = null; return 'You left it.'; }, function(err){
          if (err && err.details && err.details.left) { p.joined = false; p.via = null; forget(); }
          return BoldProjectJoin.leaveError(err, p.title);
        });
      });
      return;
    }
    BoldCommitmentForm.prompt(p.title || 'Join project').then(function(commitment){
      if (!commitment) return;
      if (st.ask) {
        BOLD.confirmAction({ title: 'Ask to join “' + name + '”?', go: 'Ask', effects: ['Send its owner a Slack message asking to join; once they accept, you’re on it'] }).then(function(ok){
          if (ok) go('Asking…', function(){ return fn('projectInvite', { action: 'ask', commitment: commitment, id: id, board: p.boardId || null }); }, function(){ p.asked = true; }, function(err){ return (err && err.message) || 'Couldn’t ask. Try again.'; });
        });
        return;
      }
      BOLD.confirmAlways({ title: 'Join “' + name + '”?', go: 'Join', effects: [
        p.slackChannel ? { key: 'slack', text: 'Invite you to ' + p.slackChannel + ' on Slack' } : '',
        'Add you to its meeting on Google Calendar, if it has one (Google emails you the invitation)',
        'Share its slides and notes on Google Drive with you'].filter(Boolean) }).then(function(ok){
          if (ok) go('Joining…', function(){ return fn('projectWorkspace', { action: 'join', commitment: commitment, id: id, board: p.boardId || null, slack: ok.skip.slack ? false : undefined }); }, function(r){
            var slack = r.slack || {};
            p.joined = true; p.via = 'joined';
            // Its page is open to them now.
            return [esc(slack.error || ''), p.titleOnly ? link('Open it', address(p)) : '', slack.url ? link('Open in Slack', slack.url) : ''].filter(Boolean).join(' · ');
          }, function(err){ return (err && err.message) || 'Couldn’t join the project.'; });
        });
    });
  }

  BoldLists.extend('projects', {
    watch: function(db, cb, fail){
      var on = true, email = BOLD.getAuth().currentUser.email, key = 'getAllProjects:' + email.toLowerCase();
      me = email.toLowerCase();
      // Once this visit has read their access, so what's kept is checked against it.
      BOLD.onFreshAccess(function(){
        if (!on) return;
        var hit = kept(key);
        if (hit) cb(docs(hit.d));
        if (hit && Date.now() - hit.t < KEEP && whole(hit.d)) return;
        fn('getAllProjects').then(function(r){ keep(key, r.data || {}); if (on) cb(docs(r.data || {})); }, function(err){ if (on && !hit) fail(err); else console.error('[BOLD Projects] reading them again failed', err); });
      });
      return function(){ on = false; };
    },
    inTab: function(row, t){ return row.data.tab === t; },
    isMine: function(row){ var p = byPid[row.data.pid]; return !!p.joined || row.data.people.indexOf(me) >= 0; },
    choice: function(k, v, rows){ return k === 'people' ? names[v] || v : v + ' (' + rows.filter(function(r){ return (r.data.keywords || []).indexOf(v) >= 0; }).length + ')'; },
    words: function(row){ var p = row.data; return [p.abstract, p.slackChannel, p.owner, p.boardLabel].concat(p.keywords || [], p.people.map(function(k){ return names[k]; })); },
    addHref: function(level){ return 'projects-register.html' + (level === 'project' ? '' : '#level=' + level); },
    badges: function(row){ return row.data.projectKind === 'pan' ? ['Pan-project'] : []; },
    metaHtml: function(row){
      var p = row.data, out = [], ups = (p.parents || []).map(function(id){ return byPid[id]; }).filter(Boolean);
      // Only its title, to join, for whoever has Projects' Edit but not View.
      if (p.titleOnly) out.push(p.level !== 'project' ? 'Join one of its stepping stones' : p.talk ? 'Its people see it: talk to the lead, who adds you if it fits' : p.ask ? 'Its people see it: ask to join, and its owner decides' : 'Join it to see it');
      // A project submitted to more than one venue shows its latest.
      else if (p.boardId) out.push('In: ' + link(p.boardLabel, 'audit-board.html#board=' + q(p.boardId)) + (p.earlier ? ' (+' + p.earlier + ' earlier)' : ''));
      // Proposed (#226): its budget, and whether it waits or was declined.
      else if (p.proposal && p.proposal.status !== 'approved') out.push((p.proposal.status === 'declined' ? 'Declined' : 'Waiting for a PI or admin') + ' · ' + (p.proposal.more && p.proposal.gpuHours ? p.proposal.gpuHours.toLocaleString('en-GB') + ' GPU hours' : 'standard compute'));
      else out.push('No venue yet');
      // What it's part of (#248), or that it isn't linked yet.
      if (ups.length) out.push('Part of: ' + ups.map(function(u){ return u.titleOnly ? esc(u.title) : link(u.title, address(u)); }).join(', '));
      else if ((p.problems || []).length) out.push('Explores ' + p.problems.length + ' problem' + (p.problems.length > 1 ? 's' : ''));
      else if (!BoldResearch.linked(p)) out.push('<span class="level-badge lv-unlinked" title="Say what it’s part of, on its page">Not linked yet</span>');
      if (p.slackChannel && !p.titleOnly) out.push(p.slackUrl ? link(p.slackChannel, p.slackUrl) : esc(p.slackChannel));
      if (p.owner) out.push(esc(p.owner));
      return out.join(' · ');
    },
    line: function(row){
      var p = row.data, on = document.querySelector('.list-filter[data-param="keyword"]').value;
      // Its health (project-health.js), for whoever sees it in full; its review's stage only while it's in submission.
      return (p.health ? '<div class="proj-health">' + BoldHealth.html(p.health) + '</div>' : '') +
        ((p.keywords || []).length ? '<div class="proj-keywords">' + p.keywords.map(function(k){ return '<button type="button" class="kw-tag' + (on === k ? ' active' : '') + '" data-filter="keyword" data-value="' + esc(k) + '" aria-pressed="' + (on === k) + '">' + esc(k) + '</button>'; }).join('') + '</div>' : '') +
        (p.tab === 'submission' && (p.badges || []).length ? '<div class="proj-badges">' + p.badges.map(function(b){ return '<span class="badge badge-' + String(b.kind).replace(/[^a-z_-]/g, '') + '">' + esc(b.label) + '</span>'; }).join('') + '</div>' : '');
    },
    // A northstar or a moonshot isn't joined (#248): its stepping stones are.
    aside: function(row){
      var p = byPid[row.data.pid], st = BoldProjectJoin.joinState(p);
      return row.data.level !== 'project' ? '' : '<div class="join-wrap"><button type="button" class="join-btn" data-act="join"' + (doing[p.pid] || st.disabled ? ' disabled' : '') + ' title="' + esc(st.title) + '">' + esc(doing[p.pid] || st.label) + '</button>' +
        '<span class="join-msg" role="status">' + (said[p.pid] || '') + '</span></div>';
    },
    act: join,
    reset: function(){ if (!BOLD.getAuth().currentUser) forget(); },
  });
  // A project's page goes back to the list as it was left.
  window.addEventListener('pagehide', function(){ try { sessionStorage.setItem('boldProjects:back', location.hash); } catch (e){} });
})();
