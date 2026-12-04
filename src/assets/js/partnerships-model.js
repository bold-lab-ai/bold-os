// Pure data model, validation, sorting, filtering, summary, and paper acknowledgment
// compilation helpers for Partnerships (partnerships.html, project.html, functions/api.js).
// Plain classic script so the browser and Node unit tests (via vm) share the exact logic.
(function(root){
  'use strict';

  var STATUSES = ['active', 'discussion', 'inactive'];
  var STATUS_META = {
    active:     { key: 'active',     label: 'Active',        light: 'green', rank: 0 },
    discussion: { key: 'discussion', label: 'In discussion', light: 'amber', rank: 1 },
    inactive:   { key: 'inactive',   label: 'Inactive',      light: 'red',   rank: 2 },
  };

  var ACK_SCOPES = ['person', 'project', 'lab'];
  var ACK_SCOPE_LABELS = {
    person:  'Member sign-up',
    project: 'Project compute / grant',
    lab:     'Lab-wide default',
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

  function ackScopeLabel(scope){
    return ACK_SCOPE_LABELS[String(scope || '').toLowerCase()] || '';
  }

  function validUrl(u){
    return u === '' || /^https:\/\/\S+$/.test(u);
  }

  function validSince(s){
    return s === '' || /^\d{4}(-\d{2}(-\d{2})?)?$/.test(s);
  }

  function validateAck(raw){
    if (raw === undefined || raw === null) return { ok: true, data: null };
    if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'ack must be an object.' };
    var scope = String(raw.scope || '').trim().toLowerCase();
    var grantId = String(raw.grantId || '').trim();
    var template = String(raw.template || '').trim();
    var latex = String(raw.latex || '').trim();
    if (ACK_SCOPES.indexOf(scope) === -1) return { ok: false, error: 'ack.scope must be person, project, or lab.' };
    if (!template) return { ok: false, error: 'ack.template is required when ack is set.' };
    if (template.length > 1000) return { ok: false, error: 'ack.template must be 1,000 characters or fewer.' };
    if (grantId.length > 80) return { ok: false, error: 'ack.grantId must be 80 characters or fewer.' };
    if (latex.length > 1200) return { ok: false, error: 'ack.latex must be 1,200 characters or fewer.' };
    var out = { scope: scope, grantId: grantId, template: template };
    if (latex) out.latex = latex;
    return { ok: true, data: out };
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

    var ackRes = validateAck(raw.ack);
    if (!ackRes.ok) return ackRes;

    var data = {
      name: name,
      status: status,
      contributionType: contributionType,
      contribution: contribution,
      owner: owner,
      contact: contact,
      url: url,
      since: since,
      notes: notes,
    };
    if (ackRes.data) data.ack = ackRes.data;
    return { ok: true, data: data };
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
    var mySet = Array.isArray(o.mySources) ? o.mySources : null;
    var onlyMine = !!o.onlyMine;
    var words = String(o.query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    return sortPartnerships(list).filter(function(p){
      if (!p) return false;
      var st = normalizeStatus(p.status);
      if (tab !== 'all' && st !== tab) return false;
      if (type && normalizeContributionType(p.contributionType) !== type) return false;
      if (onlyMine && (!mySet || mySet.indexOf(p.id) === -1)) return false;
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
        p.ack && p.ack.grantId,
        p.ack && p.ack.template,
      ].join(' ').toLowerCase();
      return words.every(function(w){ return hay.indexOf(w) !== -1; });
    });
  }

  /* ---------- auto-compiled project acknowledgments ---------- */

  function initialsOf(name){
    var parts = String(name || '').trim().split(/[\s-]+/).filter(Boolean);
    if (!parts.length) return '';
    return parts.map(function(w){ return w.charAt(0).toUpperCase(); }).join('');
  }

  function joinNames(names){
    var list = (names || []).filter(Boolean);
    if (list.length === 0) return '';
    if (list.length === 1) return list[0];
    if (list.length === 2) return list[0] + ' and ' + list[1];
    return list.slice(0, -1).join(', ') + ', and ' + list[list.length - 1];
  }

  function escapeLatex(text){
    return String(text || '')
      .replace(/\\/g, '\\textbackslash{}')
      .replace(/([&%$#_{}])/g, '\\$1')
      .replace(/~/g, '\\textasciitilde{}')
      .replace(/\^/g, '\\textasciicircum{}');
  }

  function fillAckTemplate(template, namesList){
    var count = namesList.length;
    var joined = joinNames(namesList);
    return String(template || '')
      .replace(/\{names\}/g, joined)
      .replace(/\{is_are\}/g, count === 1 ? 'is' : 'are')
      .replace(/\{was_were\}/g, count === 1 ? 'was' : 'were')
      .replace(/\{has_have\}/g, count === 1 ? 'has' : 'have')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Compiles deduplicated paper acknowledgments from:
  //   1. `scope: 'person'` partnerships signed up to by any project author (in author order)
  //   2. `scope: 'project'` partnerships selected on the project (e.g. compute clusters / project grants)
  //   3. `scope: 'lab'` partnerships (active lab-wide defaults)
  // Defaults: nameStyle = 'full' ('full' | 'initials'), format = 'text' ('text' | 'latex').
  function compileProjectAcks(opts){
    var o = opts || {};
    var partnerships = Array.isArray(o.partnerships) ? o.partnerships : [];
    var authors = Array.isArray(o.authors) ? o.authors : [];
    var membersByEmail = o.membersByEmail || {};
    var projectSources = Array.isArray(o.projectSources) ? o.projectSources : [];
    var nameStyle = o.nameStyle === 'initials' ? 'initials' : 'full';

    var byId = {};
    partnerships.forEach(function(p){ if (p && p.id) byId[p.id] = p; });

    var personAckOrder = [];
    var personAuthorsById = {};
    var authorsWithoutFunding = [];
    var seenAuthorEmails = {};

    authors.forEach(function(a){
      if (!a) return;
      var email = String(a.email || '').trim().toLowerCase();
      var fullName = String(a.name || (email && membersByEmail[email] && membersByEmail[email].name) || email || '').trim();
      if (!fullName) return;
      if (email) {
        if (seenAuthorEmails[email]) return;
        seenAuthorEmails[email] = true;
      }
      var rec = email ? membersByEmail[email] : null;
      var rawSources = rec && Array.isArray(rec.fundingSources) ? rec.fundingSources : [];
      var matched = [];
      rawSources.forEach(function(sid){
        var p = byId[sid];
        if (!p || !p.ack || p.ack.scope !== 'person') return;
        if (matched.indexOf(sid) !== -1) return;
        matched.push(sid);
        if (!personAuthorsById[sid]) {
          personAuthorsById[sid] = [];
          personAckOrder.push(sid);
        }
        var label = nameStyle === 'initials' ? (initialsOf(fullName) || fullName) : fullName;
        if (personAuthorsById[sid].indexOf(label) === -1) personAuthorsById[sid].push(label);
      });
      if (!matched.length) authorsWithoutFunding.push(fullName);
    });

    var sentences = [];
    var usedIds = {};

    // 1. Person-level funding (ordered by catalog order so output stays deterministic)
    partnerships.forEach(function(p){
      if (!p || !p.id || !p.ack || p.ack.scope !== 'person') return;
      var who = personAuthorsById[p.id];
      if (!who || !who.length) return;
      usedIds[p.id] = true;
      var text = fillAckTemplate(p.ack.template, who);
      var latex = p.ack.latex
        ? fillAckTemplate(p.ack.latex, who.map(escapeLatex))
        : escapeLatex(text);
      sentences.push({
        id: p.id,
        name: p.name,
        scope: 'person',
        grantId: p.ack.grantId || '',
        authors: who.slice(),
        text: text,
        latex: latex,
      });
    });

    // 2. Project-level compute & grants (deduplicated, in catalog order)
    var projectSet = {};
    projectSources.forEach(function(sid){ projectSet[String(sid)] = true; });
    partnerships.forEach(function(p){
      if (!p || !p.id || !p.ack || p.ack.scope !== 'project') return;
      if (!projectSet[p.id] || usedIds[p.id]) return;
      usedIds[p.id] = true;
      var text = String(p.ack.template || '').trim();
      var latex = p.ack.latex ? String(p.ack.latex).trim() : escapeLatex(text);
      sentences.push({
        id: p.id,
        name: p.name,
        scope: 'project',
        grantId: p.ack.grantId || '',
        authors: [],
        text: text,
        latex: latex,
      });
    });

    // 3. Lab-wide defaults (active only)
    partnerships.forEach(function(p){
      if (!p || !p.id || !p.ack || p.ack.scope !== 'lab') return;
      if (normalizeStatus(p.status) !== 'active' || usedIds[p.id]) return;
      usedIds[p.id] = true;
      var text = String(p.ack.template || '').trim();
      var latex = p.ack.latex ? String(p.ack.latex).trim() : escapeLatex(text);
      sentences.push({
        id: p.id,
        name: p.name,
        scope: 'lab',
        grantId: p.ack.grantId || '',
        authors: [],
        text: text,
        latex: latex,
      });
    });

    var textParagraph = sentences.map(function(s){ return s.text; }).join(' ');
    var latexBlock = sentences.length
      ? '\\section*{Acknowledgments}\n' + sentences.map(function(s){ return s.latex; }).join(' ')
      : '';

    return {
      sentences: sentences,
      text: textParagraph,
      latex: latexBlock,
      authorsWithoutFunding: authorsWithoutFunding,
      hasAcks: sentences.length > 0,
    };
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
    ACK_SCOPES: ACK_SCOPES,
    ACK_SCOPE_LABELS: ACK_SCOPE_LABELS,
    CONTRIBUTION_TYPES: CONTRIBUTION_TYPES,
    normalizeStatus: normalizeStatus,
    normalizeContributionType: normalizeContributionType,
    statusInfo: statusInfo,
    contributionTypeLabel: contributionTypeLabel,
    ackScopeLabel: ackScopeLabel,
    validUrl: validUrl,
    validSince: validSince,
    validateAck: validateAck,
    validatePartnership: validatePartnership,
    sortPartnerships: sortPartnerships,
    summarizePartnerships: summarizePartnerships,
    filterPartnerships: filterPartnerships,
    initialsOf: initialsOf,
    joinNames: joinNames,
    escapeLatex: escapeLatex,
    fillAckTemplate: fillAckTemplate,
    compileProjectAcks: compileProjectAcks,
    newTagsInText: newTagsInText,
  };

  root.BoldPartnerships = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
