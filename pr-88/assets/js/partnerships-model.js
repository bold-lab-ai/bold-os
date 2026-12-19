// Pure data model, validation, sorting, filtering, summary, and paper acknowledgment
// compilation helpers for Partnerships (partnerships.html, project.html, functions/api.js).
// Shared by the server and the pages, as merge.js: copied to assets/js/ by eleventy.config.js.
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
    lab:     'Every paper',
    project: 'Papers that used it (ticked on the project)',
    person:  'The authors it funds (who sign up here)',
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
    var bibtex = String(raw.bibtex || '').trim();
    if (ACK_SCOPES.indexOf(scope) === -1) return { ok: false, error: 'Choose the papers it goes on.' };
    if (!template) return { ok: false, error: 'Write the acknowledgment.' };
    if (scope === 'person' && template.indexOf('{names}') === -1) return { ok: false, error: 'Write {names} in the acknowledgment where the authors go.' };
    if (scope !== 'person' && /\{[a-z_]+\}/.test(template)) return { ok: false, error: 'Only an acknowledgment for the authors it funds can have {names} and the like.' };
    if (template.length > 1000) return { ok: false, error: 'The acknowledgment must be 1,000 characters or fewer.' };
    if (grantId.length > 80) return { ok: false, error: 'The grant number must be 80 characters or fewer.' };
    if (latex.length > 1200) return { ok: false, error: 'The LaTeX must be 1,200 characters or fewer.' };
    if (bibtex.length > 2000) return { ok: false, error: 'The BibTeX must be 2,000 characters or fewer.' };
    var out = { scope: scope, grantId: grantId, template: template };
    if (latex) out.latex = latex;
    if (bibtex) out.bibtex = bibtex;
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

  // One pass, so what an escape writes isn't escaped again.
  var LATEX = { '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' };
  function escapeLatex(text){
    return String(text || '').replace(/[\\&%$#_{}~^]/g, function(c){ return LATEX[c] || '\\' + c; });
  }

  // A partnership's id, from its name.
  function slugifyId(name){
    return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-+|-+$/g, '');
  }

  function fillAckTemplate(template, namesList){
    var count = namesList.length;
    var joined = joinNames(namesList);
    return String(template || '')
      .replace(/\{names\}/g, joined)
      .replace(/\{acknowledges\}/g, count === 1 ? 'acknowledges' : 'acknowledge')
      .replace(/\{is_are\}/g, count === 1 ? 'is' : 'are')
      .replace(/\{was_were\}/g, count === 1 ? 'was' : 'were')
      .replace(/\{has_have\}/g, count === 1 ? 'has' : 'have')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // A paper's acknowledgments, as the BOLDiquette's (ML Conference Cycle › Acknowledgments): the lab's
  // (scope 'lab', active ones) on every paper, then what the project used (`project`, ticked on it), then each
  // author's own funding (`person`, what they signed up to), by initials, unless nameStyle is 'full'.
  // → { sentences, text, latex, bibtex, projectSources, authorsWithoutFunding, hasAcks }
  function compileProjectAcks(opts){
    var o = opts || {};
    var partnerships = sortPartnerships(Array.isArray(o.partnerships) ? o.partnerships : []).filter(function(p){ return p && p.id && p.ack; });
    var membersByEmail = o.membersByEmail || {};
    var picked = Array.isArray(o.projectSources) ? o.projectSources : [];

    // Its authors, once each: by email, or by name without one.
    var seen = {}, authors = [];
    (Array.isArray(o.authors) ? o.authors : []).forEach(function(a){
      if (!a) return;
      var email = String(a.email || '').trim().toLowerCase();
      var rec = (email && membersByEmail[email]) || null;
      var name = String(a.name || (rec && rec.name) || email || '').trim();
      var key = email || 'name:' + name.toLowerCase();
      if (!name || seen[key]) return;
      seen[key] = true;
      authors.push({ name: name, sources: rec && Array.isArray(rec.fundingSources) ? rec.fundingSources : [] });
    });
    // Two authors with the same initials are named in full, so neither goes missing.
    var counts = {};
    authors.forEach(function(a){ a.initials = initialsOf(a.name); counts[a.initials] = (counts[a.initials] || 0) + 1; });
    authors.forEach(function(a){ a.label = o.nameStyle === 'full' || !a.initials || counts[a.initials] > 1 ? a.name : a.initials; });

    var sentences = [], funded = [];
    function add(p, who){
      var fill = function(t, names){ return who ? fillAckTemplate(t, names) : String(t || '').trim(); };
      var names = (who || []).map(function(a){ return a.label; });
      var text = fill(p.ack.template, names);
      sentences.push({ id: p.id, name: p.name, scope: p.ack.scope, grantId: p.ack.grantId || '', authors: names, text: text,
        latex: p.ack.latex ? fill(p.ack.latex, names.map(escapeLatex)) : escapeLatex(text), bibtex: p.ack.bibtex || '' });
    }
    partnerships.forEach(function(p){ if (p.ack.scope === 'lab' && normalizeStatus(p.status) === 'active') add(p); });
    partnerships.forEach(function(p){ if (p.ack.scope === 'project' && picked.indexOf(p.id) !== -1) add(p); });
    partnerships.forEach(function(p){
      if (p.ack.scope !== 'person') return;
      var who = authors.filter(function(a){ return a.sources.indexOf(p.id) !== -1; });
      who.forEach(function(a){ if (funded.indexOf(a) === -1) funded.push(a); });
      if (who.length) add(p, who);
    });

    return {
      sentences: sentences,
      text: sentences.map(function(s){ return s.text; }).join(' '),
      latex: sentences.length ? '\\section*{Acknowledgments}\n' + sentences.map(function(s){ return s.latex; }).join(' ') : '',
      bibtex: sentences.map(function(s){ return s.bibtex; }).filter(Boolean).join('\n\n'),
      projectSources: sentences.filter(function(s){ return s.scope === 'project'; }).map(function(s){ return s.id; }),
      authorsWithoutFunding: authors.filter(function(a){ return funded.indexOf(a) === -1; }).map(function(a){ return a.name; }),
      hasAcks: sentences.length > 0,
    };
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
    slugifyId: slugifyId,
  };

  root.BoldPartnerships = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
