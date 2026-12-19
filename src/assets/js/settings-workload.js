// Settings › Workload tab (settings.html#workload):
// PIs and admins configure full-time expectations, overwork/underwork thresholds,
// session-stitching gap, and central LLM usage endpoints (settings/workload).
(function(){
  'use strict';
  var esc = BOLD.escapeHtml;

  function callSettings(payload){
    return firebase.app().functions('europe-west2').httpsCallable('workloadSettings')(payload).then(function(r){ return r.data; });
  }

  function mount(el){
    if (!el) return;
    var state = { settings: null, loading: true, saving: false, msg: '', error: '' };

    function draw(){
      if (state.loading && !state.settings) { el.innerHTML = '<p class="proj-msg">Loading workload settings…</p>'; return; }
      var s = state.settings;
      if (!s) { el.innerHTML = '<p class="st-error">' + esc(state.error || 'Could not load settings.') + '</p>'; return; }
      el.innerHTML = '<form class="event-form join-form" id="wtSettingsForm">' +
        '<fieldset class="md-group"><legend>Full-time expectations &amp; overwork / underwork thresholds</legend>' +
          '<p class="proj-meta">Used across Projects › Progress and People › Workload to compute % of full-time expectations and automatic status flags.</p>' +
          '<label>Default full-time capacity (hours/week) <input type="number" step="0.5" min="5" max="80" id="wsCap" value="' + esc(String(s.defaultCapacityHours)) + '"></label>' +
          '<label>Overworking threshold (ratio of capacity, e.g. 1.2 = 120% / 48h) <input type="number" step="0.05" min="1" max="2.5" id="wsOverRatio" value="' + esc(String(s.overworkHoursRatio)) + '"></label>' +
          '<label>Overworking active days threshold (out of 7 days) <input type="number" step="1" min="5" max="7" id="wsOverDays" value="' + esc(String(s.overworkActiveDays)) + '"></label>' +
          '<label>Underworking threshold (% of full-time expectation) <input type="number" step="1" min="5" max="95" id="wsUnderPct" value="' + esc(String(s.underworkFullTimePct)) + '"></label>' +
          '<label>Session-stitching idle gap (minutes) <input type="number" step="1" min="5" max="60" id="wsGap" value="' + esc(String(s.sessionGapMinutes)) + '"></label>' +
          '<label>Generate meeting summary (hours before meeting) <input type="number" step="1" min="1" max="24" id="wsLead" value="' + esc(String(s.summaryLeadHoursBeforeMeeting)) + '"></label>' +
        '</fieldset>' +
        '<fieldset class="md-group"><legend>Central LLM usage &amp; deduplication</legend>' +
          '<p class="proj-meta">Hosts listed here are deduplicated when a local coding agent routes through a shared lab proxy.</p>' +
          '<label>Central proxy hosts (comma-separated) <input type="text" id="wsHosts" value="' + esc((s.centralHosts || []).join(', ')) + '"></label>' +
          '<label>Central usage API URL (optional https:// endpoint) <input type="url" id="wsUrl" placeholder="https://llm.bold-lab.ai/..." value="' + esc(s.centralUsageUrl || '') + '"></label>' +
        '</fieldset>' +
        (state.error ? '<p class="st-error">' + esc(state.error) + '</p>' : '') +
        (state.msg ? '<p class="proj-meta">' + esc(state.msg) + '</p>' : '') +
        '<div class="event-form-actions"><button type="submit" class="btn-box is-primary"' + (state.saving ? ' disabled' : '') + '>' + (state.saving ? 'Saving…' : 'Save workload settings') + '</button></div>' +
      '</form>';

      el.querySelector('#wtSettingsForm').addEventListener('submit', function(e){
        e.preventDefault();
        state.saving = true; state.error = ''; state.msg = ''; draw();
        var next = Object.assign({}, s, {
          defaultCapacityHours: Number(el.querySelector('#wsCap').value),
          overworkHoursRatio: Number(el.querySelector('#wsOverRatio').value),
          overworkActiveDays: Number(el.querySelector('#wsOverDays').value),
          underworkFullTimePct: Number(el.querySelector('#wsUnderPct').value),
          sessionGapMinutes: Number(el.querySelector('#wsGap').value),
          summaryLeadHoursBeforeMeeting: Number(el.querySelector('#wsLead').value),
          centralHosts: el.querySelector('#wsHosts').value.split(',').map(function(x){ return x.trim(); }).filter(Boolean),
          centralUsageUrl: el.querySelector('#wsUrl').value.trim()
        });
        callSettings({ action: 'set', settings: next }).then(function(res){
          state.saving = false; state.settings = res.settings; state.msg = 'Saved.'; draw();
        }).catch(function(err){
          state.saving = false; state.error = (err && err.message) || 'Could not save settings.'; draw();
        });
      });
    }

    draw();
    callSettings({ action: 'get' }).then(function(res){
      state.loading = false; state.settings = res.settings; draw();
    }).catch(function(err){
      state.loading = false; state.error = (err && err.message) || 'Could not load settings.'; draw();
    });
  }

  window.SettingsWorkload = { mount: mount };
})();
