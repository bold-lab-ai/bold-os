// One row per venue card. The link fields are independent of the Internal Review stage.
(function(){
  'use strict';
  const el = id => document.getElementById(id), esc = BOLD.escapeHtml;
  const filters = el('paperFilters'), search = el('paperSearch'), venue = el('paperVenue'), source = el('paperSource');
  const clear = el('paperClear'), rows = el('paperRows'), count = el('paperCount'), msg = el('paperMessage');
  const more = el('paperMore'), copy = el('paperCopy'), links = el('paperLinks');
  if (!filters || !BOLD.getAuth()) return;
  const db = firebase.firestore(BOLD.getApp()), boards = db.collection('boards');
  const params = new URLSearchParams(location.hash.slice(1));
  const pageSize = 20, active = new Map();
  let selected = params.get('venue') || '', venues = [], shown = pageSize;
  let user, grant, session, ready = false;
  for (const opt of source.options) if (opt.value === params.get('source')) opt.selected = true;

  function clean(value){ return typeof value === 'string' ? value.trim() : ''; }
  function fold(value){ return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(); }

  function paper(venue, doc){
    const x = doc.data(), authors = (Array.isArray(x.authors) ? x.authors : [])
      .map(a => clean(typeof a === 'string' ? a : a && a.name)).filter(Boolean);
    if (clean(x.pi) && !authors.includes(x.pi)) authors.push(x.pi);
    const title = clean(x.title) || 'Untitled paper', abstract = clean(x.abstractText) || clean(x.abstract);
    const stage = STATUS_LABELS[STATUS_MIGRATIONS[x.status] || x.status];
    const outcome = OUTCOME_LABELS[x.outcome] || OUTCOME_LABELS[x.status];
    const labels = [...new Set([stage, outcome].filter(t => typeof t === 'string'))];
    const key = encodeURIComponent(doc.id), board = encodeURIComponent(venue.id);
    const sources = [];
    function add(kind, label, value){
      if (!/^https?:\/\//i.test(clean(value))) return;
      let url;
      try { url = new URL(value); } catch (_) { return; }
      if (url.username || url.password) return;
      if (kind === 'submission' && /(^|\.)openreview\.net$/.test(url.hostname)) label = 'OpenReview';
      sources.push({kind, label, href: url.href});
    }
    add('submission', 'Submission', x.submissionLink);
    add('arxiv', 'arXiv', x.arxivLink);
    add('camera', 'Camera-ready', x.cameraReadyLink);
    add('overleaf', 'Overleaf', x.overleafLink);
    const keywords = Array.isArray(x.keywords) ? x.keywords.map(clean) : [];
    return {
      title, authors, abstract, labels, sources, venue:venue.label, boardURL:'audit-board.html#board=' + board,
      cardURL:'audit-board.html#board=' + board + '&card=' + key,
      projectURL:x.registrationKind === 'past_paper' ? '' : 'project.html#id=' + key + '&board=' + board,
      problemURL:clean(x.openProblemId) ? 'problem.html?problem=' + encodeURIComponent(x.openProblemId) : '',
      text:fold([title, venue.label, ...authors, ...keywords, ...labels, abstract].join(' '))
    };
  }

  function row(p, expanded){
    const actions = p.sources.map(s => '<a href="' + esc(s.href) + '" target="_blank" rel="noopener noreferrer">' + s.label + '</a>');
    if (!actions.length) actions.push('<span>No paper link</span>');
    if (p.projectURL && BOLD.can('projects','list')) actions.push('<a href="' + esc(p.projectURL) + '">Project</a>');
    if (p.problemURL && BOLD.can('problem-bank','view')) actions.push('<a href="' + esc(p.problemURL) + '">Problem</a>');
    return '<li><div class="proj-main">' +
      '<div class="paper-heading"><a href="' + esc(p.boardURL) + '">' + esc(p.venue) + '</a>' +
      (p.labels.length ? '<span class="badge">' + esc(p.labels.join(' · ')) + '</span>' : '') + '</div>' +
      '<a class="proj-title" target="_blank" rel="noopener" title="Open the review card in a new tab" href="' + esc(p.cardURL) + '">' + esc(p.title) + '</a>' +
      (p.authors.length ? '<span class="proj-meta">' + esc(p.authors.join(', ')) + '</span>' : '') +
      (p.abstract ? '<details class="paper-abstract"' + (expanded.has(p.cardURL) ? ' open' : '') + '><summary>Abstract</summary><p>' + esc(p.abstract) + '</p></details>' : '') +
      '<div class="paper-actions">' + actions.join('') + '</div></div></li>';
  }

  function draw(){
    const all = venues.flatMap(v => active.get(v.id)?.papers || []);
    const query = fold(search.value.trim()).split(/\s+/), kind = source.value;
    const matches = all.filter(p => query.every(q => p.text.includes(q)) &&
      (!kind || (kind === 'missing' ? !p.sources.some(s => s.kind === 'submission') : p.sources.some(s => s.kind === kind))));
    const waiting = [...active.values()].some(v => v.loading);
    const errors = [...active.values()].filter(v => v.failed).map(v => v.label);
    msg.textContent = errors.length ? 'Could not load ' + errors.join(', ') + '. Reload to try again.'
      : selected && !active.has(selected) ? 'This venue is unavailable. Choose another venue.' : '';
    clear.hidden = !(selected || kind || search.value);
    count.textContent = waiting ? 'Loading papers…' : !matches.length ? (all.length ? 'No matches.' : 'No papers to show.')
      : matches.length + (matches.length < all.length ? ' of ' + all.length : '') +
        (all.length === 1 ? ' paper' : ' papers') + ' · ' +
        matches.filter(p => p.sources.some(s => s.kind === 'submission')).length + ' with a submission link';
    // Keep an abstract open if another venue arrives or the reader asks for more rows.
    const expanded = new Set([...rows.querySelectorAll('details[open]')].map(d =>
      d.closest('li').querySelector('.proj-title').getAttribute('href')));
    rows.innerHTML = matches.slice(0,shown).map(p => row(p, expanded)).join('');
    more.hidden = matches.length <= shown;
    // This list stays inside the lab. Never copy Overleaf edit links or other private URLs.
    copy.hidden = !matches.length || waiting || !!errors.length;
    links.innerHTML = copy.hidden ? '' : BOLD.copyBoxHtml(matches.map(p => new URL(p.cardURL,location.href).href).join('\n'));
  }

  function followPapers(){
    const wanted = venues.filter(v => !selected || v.id === selected);
    for (const [id,v] of active) {
      if (!wanted.some(w => w.id === id && w.label === v.label)) { v.stop(); active.delete(id); }
    }
    for (const v of wanted){
      if (active.has(v.id)) continue;
      const stream = {label:v.label, loading:true, papers:[]};
      active.set(v.id, stream);
      stream.stop = boards.doc(v.id).collection('cards').onSnapshot({includeMetadataChanges:true}, snap => {
        if (active.get(v.id) !== stream || snap.metadata.fromCache) return;
        stream.loading = false;
        stream.papers = snap.docs.map(d => paper(v,d)).sort((a,b) => a.title.localeCompare(b.title));
        draw();
      }, () => {
        if (active.get(v.id) !== stream) return;
        stream.failed = true;
        stream.loading = false;
        stream.papers = [];
        draw();
      });
    }
    draw();
  }

  function reset(){
    if (session) session.stop();
    session = null;
    for (const v of active.values()) v.stop();
    active.clear();
    search.value = '';
    shown = pageSize;
    copy.open = false;
    venues = [];
    filters.hidden = copy.hidden = more.hidden = true;
    venue.innerHTML = rows.innerHTML = links.innerHTML = msg.textContent = count.textContent = '';
  }

  function sync(){
    const allowed = ready && user && grant && grant.e === user.email && BOLD.can('ml-cycle','view');
    if (!allowed) { reset(); return; }
    if (session && session.uid === user.uid) { draw(); return; }
    reset();
    count.textContent = 'Loading venues…';
    const current = session = {uid:user.uid};
    current.stop = boards.where('status','==','approved').onSnapshot({includeMetadataChanges:true}, snap => {
      if (current !== session || snap.metadata.fromCache) return;
      venues = snap.docs.filter(d => d.data().status === 'approved' && !d.data().archived)
        .map(d => ({id:d.id, label:clean(d.data().label) || d.id})).sort((a,b) => a.label.localeCompare(b.label));
      venue.innerHTML = '<option value="">All venues</option>' +
        (selected && !venues.some(v => v.id === selected) ? '<option selected disabled>Unavailable venue</option>' : '') +
        venues.map(v => '<option value="' + esc(v.id) + '"' + (v.id === selected ? ' selected' : '') + '>' + esc(v.label) + '</option>').join('');
      filters.hidden = false;
      followPapers();
    }, () => {
      if (current !== session) return;
      reset();
      msg.textContent = 'Could not load venues. Reload to try again.';
    });
  }

  function filter(){
    shown = pageSize;
    const next = new URLSearchParams();
    if (selected) next.set('venue',selected);
    if (source.value) next.set('source',source.value);
    const url = new URL(location.href);
    url.hash = next.toString();
    history.replaceState(null,'',url.href);
    followPapers();
  }
  venue.addEventListener('change', () => { selected = venue.value; filter(); });
  source.addEventListener('change', filter);
  search.addEventListener('input', () => { shown = pageSize; draw(); });
  clear.addEventListener('click', () => {
    selected = search.value = venue.value = source.value = '';
    filter();
    search.focus();
  });
  more.addEventListener('click', () => { shown += pageSize; draw(); });
  BOLD.onUser(u => { user = u; sync(); });
  BOLD.onFreshAccess(() => {
    ready = true;
    BOLD.onAccess(a => { grant = a; sync(); });
  });
})();
