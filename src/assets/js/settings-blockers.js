// Settings › Blockers (settings.html#blockers): Eduardo's policy controls for project decision blockers.
// Manages the 3 policy decisions in settings/blockers:
// 1. Automatic detection triggers (board labels, stalled cards + day threshold, Jude watching conversations, /blocker & agents)
// 2. Who approves a blocker
// 3. What approval spins out on BOLD.OS
// BoldBlockersSettings.mount(el, { db, me }) puts it in `el` (kept across Settings redraws) and returns its unsubscribe.
window.BoldBlockersSettings = (function(){
  var esc = BOLD.escapeHtml;

  function mount(el, opts){
    var docRef = opts.db.collection('settings').doc('blockers');
    var M = window.BoldBlockersModel;
    var saved = null;
    var draft = null;
    var busy = false, savedAt = 0, error = '', scanBusy = false, scanNote = '';

    function current(){
      return M.normalizeSettings(draft || saved);
    }
    function isDirty(){
      if (!saved || !draft) return false;
      return JSON.stringify(M.normalizeSettings(draft)) !== JSON.stringify(M.normalizeSettings(saved));
    }
    function clone(obj){
      return JSON.parse(JSON.stringify(obj));
    }
    function savedLabel(){
      if (busy) return '<span class="st-saving" role="status">Saving…</span>';
      if (!savedAt) return '<span class="st-saving" role="status"></span>';
      return '<span class="st-saving is-saved" role="status">Saved at ' +
        esc(new Date(savedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })) + '</span>';
    }

    function html(){
      if (!saved) return '<p class="proj-msg">Loading&hellip;</p>';
      var d = current();
      var dirty = isDirty();
      var triggersHtml = M.TRIGGERS.map(function(t){
        var key = t[0], label = t[1], desc = t[2];
        var checked = !!d.triggers[key];
        var extra = '';
        if (key === 'stalledCards') {
          extra = '<div class="st-stalled-days" style="margin:6px 0 0 26px;">' +
            '<label class="proj-meta">Days before a card counts as stalled ' +
            '<input type="number" class="blk-days" min="2" max="60" step="1" value="' + esc(String(d.triggers.stalledDays)) + '"' + (busy ? ' disabled' : '') + ' style="width:72px; margin-left:6px;"></label>' +
            '</div>';
        }
        return '<div class="jr-feature">' +
          '<label class="jn-check"><input type="checkbox" class="blk-trigger" data-key="' + esc(key) + '"' + (checked ? ' checked' : '') + (busy ? ' disabled' : '') + '> ' +
          '<span><strong>' + esc(label) + '</strong><br><span class="proj-meta">' + esc(desc) + '</span></span></label>' +
          extra +
        '</div>';
      }).join('');

      var approversHtml = M.APPROVER_MODES.map(function(a){
        return '<label class="jn-check"><input type="radio" name="blk-approver" value="' + esc(a[0]) + '"' + (d.approverMode === a[0] ? ' checked' : '') + (busy ? ' disabled' : '') + '> ' +
          '<span><strong>' + esc(a[1]) + '</strong><br><span class="proj-meta">' + esc(a[2]) + '</span></span></label>';
      }).join('');

      var outputsHtml = M.OUTPUT_MODES.map(function(o){
        return '<label class="jn-check"><input type="radio" name="blk-output" value="' + esc(o[0]) + '"' + (d.outputMode === o[0] ? ' checked' : '') + (busy ? ' disabled' : '') + '> ' +
          '<span><strong>' + esc(o[1]) + '</strong><br><span class="proj-meta">' + esc(o[2]) + '</span></span></label>';
      }).join('');

      var saveTitle = !dirty ? 'Nothing changed' : '';
      return '<div class="event-form join-form">' +
        '<fieldset class="md-group"><legend>Automatic detection triggers</legend>' +
          '<p class="proj-meta">Choose what automatically raises a decision blocker on a project’s page.</p>' +
          triggersHtml +
          '<div class="event-controls" style="margin-top:12px;">' +
            '<button type="button" class="btn-box blk-scan"' + (scanBusy || busy ? ' disabled' : '') + '>' + (scanBusy ? 'Scanning…' : 'Scan stalled cards now') + '</button>' +
            (scanNote ? '<span class="proj-meta" role="status">' + esc(scanNote) + '</span>' : '') +
          '</div>' +
        '</fieldset>' +
        '<fieldset class="md-group"><legend>Who approves a blocker</legend>' +
          '<p class="proj-meta">Who can approve a decision blocker and spin out the fix on BOLD.OS.</p>' +
          approversHtml +
        '</fieldset>' +
        '<fieldset class="md-group"><legend>What approval spins out on BOLD.OS</legend>' +
          '<p class="proj-meta">What happens when an approver approves a project blocker.</p>' +
          outputsHtml +
        '</fieldset>' +
        (error ? '<p class="ev-error" role="alert">' + esc(error) + '</p>' : '') +
        '<div class="event-form-actions">' +
          '<button type="button" class="ev-save blk-save"' + (busy || !dirty ? ' disabled' : '') + (saveTitle ? ' title="' + esc(saveTitle) + '"' : '') + '>' + (busy ? 'Saving…' : 'Save blocker policy') + '</button>' +
          (dirty && !busy ? '<button type="button" class="btn-text blk-cancel">Cancel</button>' : '') +
          savedLabel() +
        '</div>' +
      '</div>';
    }

    function show(){
      el.innerHTML = html();
    }

    function ensureDraft(){
      if (!draft) draft = clone(M.normalizeSettings(saved));
    }

    function save(){
      if (busy || !isDirty()) return;
      var before = M.normalizeSettings(saved);
      var next = M.normalizeSettings(draft);
      var effects = [];
      if (next.triggers.conversations && !before.triggers.conversations) {
        effects.push('Have Jude read new messages in open project conversations to spot decision bottlenecks');
      }
      if (next.triggers.stalledCards && !before.triggers.stalledCards) {
        effects.push('Automatically raise blockers and notify approvers when board cards stay stalled for ' + next.triggers.stalledDays + ' days');
      }
      (effects.length
        ? BOLD.confirmAlways({ title: 'Save blocker policy?', go: 'Save policy', effects: effects })
        : Promise.resolve(true)
      ).then(function(ok){
        if (!ok) return;
        busy = true; error = ''; show();
        docRef.set({
          triggers: next.triggers,
          approverMode: next.approverMode,
          outputMode: next.outputMode,
          updatedAt: Date.now(),
          updatedBy: opts.me
        }, { merge: true }).then(function(){
          busy = false; draft = null; savedAt = Date.now(); show();
        }).catch(function(err){
          console.error('[BOLD Settings] saving blocker policy failed', err);
          busy = false;
          error = (err && err.message) || 'Couldn’t save the blocker policy — try again.';
          show();
        });
      });
    }

    function scanNow(){
      if (scanBusy || busy) return;
      scanBusy = true; scanNote = ''; error = ''; show();
      firebase.app().functions('europe-west2').httpsCallable('scanProjectBlockers')({}).then(function(r){
        scanBusy = false;
        var n = r && r.data && typeof r.data.raised === 'number' ? r.data.raised : 0;
        scanNote = n === 0 ? 'No new stalled cards found.'
          : n === 1 ? 'Raised 1 blocker from a stalled card.'
          : 'Raised ' + n + ' blockers from stalled cards.';
        show();
      }).catch(function(err){
        console.error('[BOLD Settings] scanning stalled cards failed', err);
        scanBusy = false;
        error = (err && err.message) || 'Couldn’t scan stalled cards — try again.';
        show();
      });
    }

    el.addEventListener('change', function(e){
      var t = e.target;
      if (t.classList.contains('blk-trigger')) {
        ensureDraft();
        draft.triggers[t.getAttribute('data-key')] = !!t.checked;
        show();
      } else if (t.classList.contains('blk-days')) {
        ensureDraft();
        draft.triggers.stalledDays = M.clampDays(t.value);
        show();
      } else if (t.name === 'blk-approver') {
        ensureDraft();
        draft.approverMode = t.value;
        show();
      } else if (t.name === 'blk-output') {
        ensureDraft();
        draft.outputMode = t.value;
        show();
      }
    });

    el.addEventListener('input', function(e){
      if (e.target.classList.contains('blk-days')) {
        ensureDraft();
        var n = Number(e.target.value);
        if (n >= 2 && n <= 60) {
          draft.triggers.stalledDays = Math.round(n);
          var btn = el.querySelector('.blk-save');
          if (btn) { btn.disabled = !isDirty(); btn.title = btn.disabled ? 'Nothing changed' : ''; }
        }
      }
    });

    el.addEventListener('click', function(e){
      var btn = e.target.closest('button');
      if (!btn || btn.disabled) return;
      if (btn.classList.contains('blk-save')) save();
      else if (btn.classList.contains('blk-cancel')) { draft = null; error = ''; show(); }
      else if (btn.classList.contains('blk-scan')) scanNow();
    });

    show();
    var unsub = docRef.onSnapshot(function(snap){
      saved = M.normalizeSettings(snap.exists ? snap.data() : null);
      if (!draft) show();
    }, function(err){
      console.error('[BOLD Settings] loading settings/blockers failed', err);
      saved = M.normalizeSettings(null);
      if (!draft) show();
    });

    return unsub;
  }

  return { mount: mount };
})();
