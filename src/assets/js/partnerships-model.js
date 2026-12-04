// Pure data model, validation, sorting, filtering and summary helpers for the
// Partnerships page (partnerships.html, pages/partnerships.js).
// Plain classic script so both the browser and Node unit tests (via vm) share the
// exact same logic.
(function(root){
  'use strict';

  var STATUSES = ['active', 'discussion', 'inactive'];
  var STATUS_META = {
    active:     { key: 'active',     label: 'Active',        light: 'green', rank: 0 },
    discussion: { key: 'discussion', label: 'In discussion', light: 'amber', rank: 1 },
    inactive:   { key: 'inactive',   label: 'Inactive',      light: 'red',   rank: 2 },
  };

  var CONTRIBUTION_TYPES = [
    { key: 'compute',        label: 'Compute' },
    { key: 'funding',        label: 'Funding' },
    { key: 'data',           label: 'Data' },
    { key: 'research',       label: 'Research' },
    { key: 'infrastructure', label: 'Infrastructure' },
    { key: 'other',          label: 'Other' },
  ];
  var CONTRIBUTION_LABELS = {};
  CONTRIBUTION_TYPES.forEach(function(t){ CONTRIBUTION_LABELS[t.key] = t.label; });

  function normalizeStatus(s){
    var v = String(s || '').trim().toLowerCase();
    return STATUS_META[v] ? v : 'discussion';
  }

  function normalizeContributionType(t){
    var v = String(t || '').trim().toLowerCase();
    return CONTRIBUTION_LABELS[v] ? v : '';
  }

  function statusInfo(s){
    return STATUS_META[normalizeStatus(s)];
  }

  function contributionTypeLabel(t){
    return CONTRIBUTION_LABELS[normalizeContributionType(t)] || '';
  }

  function validUrl(u){
    return u === '' || /^https:\/\/\S+$/.test(u);
  }

  function validSince(s){
    return s === '' || /^\d{4}(-\d{2}(-\d{2})?)?$/.test(s);
  }

  function validatePartnership(input){
    var raw = input || {};
    var name = String(raw.name || '').trim();
    var status = String(raw.status || '').trim().toLowerCase();
    var contributionType = normalizeContributionType(raw.contributionType);
    var contribution = String(raw.contribution || '').trim();
    var owner = String(raw.owner || '').trim();
    var contact = String(raw.contact || '').trim();
    var url = String(raw.url || '').trim();
    var since = String(raw.since || '').trim();
    var notes = String(raw.notes || '').trim();

    if (!name) return { ok: false, error: 'Give the partner a name.' };
    if (name.length > 120) return { ok: false, error: 'Partner name must be 120 characters or fewer.' };
    if (!STATUS_META[status]) return { ok: false, error: 'Choose a status: Active, In discussion, or Inactive.' };
    if (!contribution) return { ok: false, error: 'Describe what they are contributing.' };
    if (contribution.length > 500) return { ok: false, error: 'Contribution summary must be 500 characters or fewer.' };
    if (owner.length > 120) return { ok: false, error: 'BOLD lead must be 120 characters or fewer.' };
    if (contact.length > 160) return { ok: false, error: 'Partner contact must be 160 characters or fewer.' };
    if (url.length > 500 || !validUrl(url)) return { ok: false, error: 'Link must start with https:// (or leave it empty).' };
    if (since.length > 20 || !validSince(since)) return { ok: false, error: 'Start date must be YYYY, YYYY-MM, or YYYY-MM-DD.' };
    if (notes.length > 10000) return { ok: false, error: 'Notes must be 10,000 characters or fewer.' };

    return {
      ok: true,
      data: {
        name: name,
        status: status,
        contributionType: contributionType,
        contribution: contribution,
        owner: owner,
        contact: contact,
        url: url,
        since: since,
        notes: notes,
      },
    };
  }

  function sortPartnerships(list){
    return (list || []).slice().sort(function(a, b){
      var ra = statusInfo(a && a.status).rank;
      var rb = statusInfo(b && b.status).rank;
      if (ra !== rb) return ra - rb;
      return String((a && a.name) || '').localeCompare(String((b && b.name) || ''), undefined, { sensitivity: 'base' });
    });
  }

  function summarizePartnerships(list){
    var out = { total: 0, active: 0, discussion: 0, inactive: 0, byType: {} };
    (list || []).forEach(function(p){
      if (!p) return;
      out.total++;
      var st = normalizeStatus(p.status);
      out[st]++;
      var ct = normalizeContributionType(p.contributionType);
      if (ct) out.byType[ct] = (out.byType[ct] || 0) + 1;
    });
    return out;
  }

  function filterPartnerships(list, opts){
    var o = opts || {};
    var tab = o.tab || 'all';
    var type = normalizeContributionType(o.type);
    var words = String(o.query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    return sortPartnerships(list).filter(function(p){
      if (!p) return false;
      var st = normalizeStatus(p.status);
      if (tab !== 'all' && st !== tab) return false;
      if (type && normalizeContributionType(p.contributionType) !== type) return false;
      if (!words.length) return true;
      var hay = [
        p.name,
        p.contribution,
        contributionTypeLabel(p.contributionType),
        statusInfo(st).label,
        p.owner,
        p.contact,
        p.since,
        p.notes,
      ].join(' ').toLowerCase();
      return words.every(function(w){ return hay.indexOf(w) !== -1; });
    });
  }

  // Slack @-tags added since the previous text, for BOLD.confirmAction before saving.
  var TAG_RE = /@\[([^\]]+)\]\((U[A-Z0-9]+)\)/g;
  function extractTags(text){
    var seen = {}, out = [], m;
    TAG_RE.lastIndex = 0;
    while ((m = TAG_RE.exec(String(text || ''))) !== null) {
      if (!seen[m[2]]) { seen[m[2]] = true; out.push({ id: m[2], name: m[1] }); }
    }
    return out;
  }
  function newTagsInText(before, after){
    var prev = {};
    extractTags(before).forEach(function(t){ prev[t.id] = true; });
    return extractTags(after).filter(function(t){ return !prev[t.id]; });
  }

  var api = {
    STATUSES: STATUSES,
    STATUS_META: STATUS_META,
    CONTRIBUTION_TYPES: CONTRIBUTION_TYPES,
    normalizeStatus: normalizeStatus,
    normalizeContributionType: normalizeContributionType,
    statusInfo: statusInfo,
    contributionTypeLabel: contributionTypeLabel,
    validUrl: validUrl,
    validSince: validSince,
    validatePartnership: validatePartnership,
    sortPartnerships: sortPartnerships,
    summarizePartnerships: summarizePartnerships,
    filterPartnerships: filterPartnerships,
    newTagsInText: newTagsInText,
  };

  root.BoldPartnerships = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
