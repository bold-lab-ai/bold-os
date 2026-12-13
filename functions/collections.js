// The lists of BOLD.OS: one description for each, and everything else follows from it: its page (pages/collections.njk,
// assets/js/pages/list.js), its place in the side menu and the + menu, its search, and how something is added to it:
// at once, on probation (functions/list-items.js): for PROBATION_DAYS anyone BOLD-internal can object to it.
// One file for the server, the pages (assets/js/collections.js, copied by eleventy.config.js) and the build
// (src/_data/lists.js). Plain ES5, no dependencies: BoldCollections in a page, require('./collections') here.
//
// A new list is a row in LISTS, and nothing else:
//
//   'meeting-rooms': { title: 'Meeting rooms', one: 'meeting room', note: 'Where to meet.', fields: [
//     { key: 'place', label: 'Where', required: true },
//     { key: 'seats', label: 'Seats', type: 'number' },
//     { key: 'link', label: 'Booking page', type: 'url' },
//   ] },
//
// Each of its items has a title and a description besides its `fields`, and a page of its own (meeting-room.html?id=…),
// where whoever added it, PIs and admins change and remove it, and anyone else proposes to. They're kept in Firestore list_<key>/{id}, under one rule for all such lists.
//
//   title, one      the list's name, and one item's ("Events", "event"); `plural` if it isn't one + s
//   note            the sentence under the title (HTML)
//   fields          what an item has (types: text, lines (plain, several lines; `code: true`, to copy), markdown, url, number, date, select with
//                   `options` ([value, label, tone?]: ok, warn or off, its dot), check, person (one of the lab's, by their Slack id), project, item
//                   (of another list, `of`: its key), file (kept apart: functions/item-files.js), files (text files with it: { path, content }),
//                   json); `shown: false`, left to a section of the list's own; `rows`, a longer box;
//                   `filter: true` filters the list by it (a text's values are what its items have); a number's `min`, `max`, `whole`; `initial`; `hint`, `required`, `max`, `pattern` with `say` (what's wrong), `https`
//                   (a url), `when`: another field that has to be set for it to be asked
//   titled, text    the two fields every item has, where they aren't `title` and `description`: { key, label, max, type, required }
//   changes         who changes an item at once: 'owner' (whoever added it, PIs and admins; anyone else proposes it; the default), 'edit'
//                   (whoever has the page's Edit), 'staff' (PIs and admins, who alone add to it too) or 'review' (nobody: adding one,
//                   changing it and removing it are all proposed, and there's no probation)
//   tracked         its history is written by a trigger of its own (functions/index.js TRACKED), from before it was a list
//   reviews         each proposed change is reviewed by Claude too (functions/reviewer.js)
//   idField         the field its id is kept in too
//   tabs            a select: a tab for each of its options, and #<value> opens it; or [[key, label]], which the list's own inTab decides
//   tab             the tab that opens first, on a list whose `tabs` are all it has: no All, and no On probation
//   switch          [key, label, [[value, label]]]: buttons over the list for one kind of its items at a time, the first to start
//   filters         filters that aren't a field's: [{ param (in the address), key (in an item's data; one value or several), all: 'All authors',
//                   byCount }], their options what its items have
//   views           ways to see it besides List and Grid: [[key, label]], drawn by its own `view` (BoldLists.extend)
//   ids             an item's id is asked for when it's added: { label, hint, max, required, pattern, say }
//   within          an `item` field: an item's page goes back to that one
//   nav             the menu's link its pages are under, if not its own
//   styles          stylesheets of its own (assets/css/<name>.css)
//   store, itemPage, param   its Firestore collection, its items' page and that page's parameter, if it had them before it was a list
//   thing           its items' type for the monitor and the Network (functions/monitor-things.js), if it had one
//   to              (item) → the address its title opens instead of its page, or ''
//   flat, refine    for a document that isn't its fields as they are: (document) → its fields; (its fields, checked) → { value: the document } or { error }
//   createLabel     its name in the + menu, if `one` alone doesn't say what it is
//   area            its page in Who can do what: the key (only a list with pages of its own can name another). A new list is
//                   for BOLD-internal and above until the table says otherwise
//   page            its address (default: <key>.html)
//   all             what the menu calls its page (default: All <plural>)
//   menu            how it shows in the side menu: 'items' (its own entry, listing its items; the default), 'link' (its own
//                   entry only) or 'none'; `after`: the label of the entry it comes after (default: How to)
//   sort            'title' (default), 'added' (oldest first), 'order' (set by hand) or a select (its options' order, then the title)
//   scripts         what's the list's own on its page (assets/js/lists/<key>.js, BoldLists.extend); itemScripts, on its items'
//   search          the fields searched (default: title, description and the text ones)
//
// Every item is the same base, with the same features: its page, form, probation, history, comments, proposals, search,
// notifications, the Network, Used by, and agents. What only one list's items do goes on top, never in the shared code:
// on the server, a subclass of Item (functions/item-kinds.js); in the pages, BoldLists.extend in assets/js/lists/<key>.js
// (sections and tabs of an item's page, what's above the list, what a row says).
//
// A list of several kinds of item (Events: one-off ones, and series) gives each of its `stores` what's its own: `fields`, `titled`,
// `text`, `one`, `thing`, `changes` ('own': whoever added it, PIs and admins, and nobody proposes), `release: true` (hidden until
// whoever may change it releases it, and only then on probation), `extra` (its key in BoldLists.extend). `of(store).def` is then
// that kind, described as a list of its own.
//
// A list with pages of its own (How to) names them instead of `fields`: `stores`: [{ store: its Firestore
// collection, id: the field with its id (if it keeps one), name: the field with its name (default: title), open: an item's page, one, seen: 'event' (hidden and visibleTo apply), mine: the
// field with whose it is, group: the heading its items go under, under: one that's part of another item isn't listed, at: (item) →
// its page, where that's more than its id }],
// `add`: the form for a new one (`addLabel`: what its button says; `create: false`: the + menu has its own entries for it). One closed to
// the browser (Projects, the Problem Bank) gets its items from its server function: its own `watch` (BoldLists.extend). `scripts`: what its rows say (assets/js/lists/<key>.js, BoldLists.extend).
(function(root, make){
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.BoldCollections = make();
})(typeof self !== 'undefined' ? self : this, function(){
  'use strict';

  // Who sees an event, and whom Google Calendar invites to it: a group and those above it.
  var GROUPS = [['associate', 'BOLD-associate and above'], ['internal', 'BOLD-internal and above'], ['staff', 'BOLD-staff and above'], ['exec', 'BOLD-exec']];
  var VISIBLE_TO = [['public', 'Anyone, even signed out'], ['everyone', 'Everyone signed in']].concat(GROUPS), INVITES = [['none', 'Nobody'], ['everyone', 'Everyone in BOLD']].concat(GROUPS);

  var LISTS = {
    events: {
      title: 'Events', one: 'event', area: 'events', sort: 'added', mine: true,
      note: 'Where BOLD gathers. Each series has its page, with every occurrence; they&rsquo;re on the <a href="calendar.html">Calendar</a> too.',
      about: 'Where BOLD gathers: its event series, and what’s on.',
      search: ['title', 'place', 'description'],
      stores: [
        { store: 'eventSeries', id: 'id', one: 'event series', open: 'series.html?series=', seen: 'event', mine: 'organisers',
          thing: 'series', extra: 'series', changes: 'own', release: true,
          text: { key: 'description', label: 'What it’s for', type: 'markdown', max: 5000 },
          // How often, the meeting, whom it invites and its organisers depend on one another: its own form's (pages/series.js),
          // checked by functions/series.js.
          fields: [{ key: 'visibleTo', label: 'Who can see it', type: 'select', required: true, shown: false, options: VISIBLE_TO }] },
        { store: 'events', id: 'slug', one: 'event', open: 'event.html?event=', seen: 'event', mine: 'createdBy', group: 'Once', under: { store: 'eventSeries', field: 'series' },
          thing: 'event', extra: 'event', changes: 'own', release: true,
          text: { key: 'description', label: 'Description', type: 'markdown', max: 5000 },
          fields: [
            { key: 'startDate', label: 'Starts', type: 'date', required: true, shown: false },
            { key: 'endDate', label: 'Ends', type: 'date', shown: false, hint: 'If it’s more than a day.' },
            { key: 'place', label: 'Place', max: 200, shown: false },
            { key: 'visibleTo', label: 'Who can see it', type: 'select', required: true, shown: false, options: VISIBLE_TO },
            { key: 'inviteGroup', label: 'Google Calendar invites', type: 'select', required: true, shown: false, options: INVITES },
          ],
          // One from before has neither of the last two.
          flat: function(x){ return fill({ visibleTo: 'internal', inviteGroup: 'none' }, fill(x, x.endDate && x.endDate === x.startDate ? { endDate: '' } : {})); },
          refine: function(v){ return checkEvent(v); } },
      ],
      add: 'series.html?new',
      scripts: ['local-time.js', 'project-fields.js', 'events-common.js', 'lists/events.js'],
    },
    guides: {
      title: 'How to', one: 'guide', area: 'guides',
      note: 'How we do things at BOLD. Anyone can suggest a change; someone else at BOLD reviews it.',
      about: 'How we do things at BOLD.',
      stores: [{ store: 'guides', id: 'slug', one: 'guide', open: 'guide.html?guide=' }],
      add: 'guide.html?new',
      scripts: ['lists/guides.js'],
    },
    // The Problem Bank: kept by functions/benchmark-registry.js, which gives out its problems without anyone's address.
    problems: {
      title: 'Problem Bank', one: 'problem', area: 'problem-bank', menu: 'none', create: false,
      note: '', about: 'Open research problems, their projects, registered papers and verifiers.',
      stores: [{ store: 'problemBank', id: 'id', one: 'problem', open: 'problem.html?problem=', text: 'objective' }],
      add: 'problem-new.html',
      // By its latest verifier's stage; an open one has none yet.
      tabs: [['open', 'Open'], ['implemented', 'Implemented'], ['checked', 'Checked'], ['validated', 'Validated'], ['archived', 'Archived']], tab: 'open',
      views: [['tree', 'By objective'], ['graph', 'Graph']],
      styles: ['problem-steps', 'problem-tree', 'research-graph', 'lists/problems'],
      scripts: ['problem-category.js', 'problem-projects.js', 'problem-papers.js', 'problem-tree.js', 'research-graph-model.js', 'research-graph.js', 'lists/problems.js'],
    },
    // Every project, wherever it lives: on its own (`projects`), or as a paper on a venue's board (functions/index.js getAllProjects, which
    // gives whoever is below its View the titles).
    projects: {
      title: 'Projects', one: 'project', area: 'projects', areaWhat: 'titles', menu: 'none', create: false, mine: 'Mine (an author, or joined)',
      note: '', about: 'Every project registered in BOLD.',
      stores: [{ store: 'projects', id: 'pid', one: 'project', text: 'says', open: 'project.html#id=',
        at: function(p){ return p.titleOnly ? '' : 'project.html#id=' + encodeURIComponent(p.projectId || p.cardId) + (p.boardId ? '&board=' + encodeURIComponent(p.boardId) : ''); } }],
      add: 'projects-register.html', addLabel: '+ Propose…',
      switch: ['level', 'Level', [['project', 'Stepping stones'], ['moonshot', 'Moonshots'], ['northstar', 'Northstars']]],
      tabs: [['proposed', 'Proposed'], ['planned', 'Approved'], ['ongoing', 'Ongoing'], ['submission', 'In submission'], ['completed', 'Completed']], tab: 'ongoing',
      filters: [{ param: 'author', key: 'people', all: 'All authors' }, { param: 'keyword', key: 'keywords', all: 'All keywords', byCount: true }],
      styles: ['project-commitment', 'lists/projects'],
      scripts: ['project-commitment.js', 'project-commitment-form.js', 'project-join.js', 'project-health.js', 'research-map.js', 'lists/projects.js'],
    },
    // What the lab computes on: the Compute entry of the side menu. Ours and others', which have little in common, so few
    // fields, and the rest in words. One we run lists its servers too, with their live numbers (lists/clusters.js).
    clusters: {
      title: 'Clusters', one: 'cluster',
      note: 'What we compute on, ours and our partners&rsquo;: what each is for, and how to get on it.',
      fields: [
        { key: 'managed', label: 'Run by', type: 'select', required: true, filter: true, options: [['us', 'Us'], ['partner', 'Someone else']] },
        { key: 'provider', label: 'Whose it is', hint: 'If it isn’t ours: the company, university or facility.', max: 120 },
        { key: 'gpus', label: 'GPUs', hint: 'In short, such as 2 nodes of 8 H200s.', max: 160 },
        { key: 'contact', label: 'Who to ask', hint: 'Its compute ambassador, or whoever looks after it.', max: 160 },
        { key: 'access', label: 'Getting access', type: 'markdown' },
        { key: 'rules', label: 'Using it', type: 'markdown', hint: 'Its limits and storage, and how to run a job.' },
        { key: 'docs', label: 'Documentation', type: 'url' },
      ],
      scripts: ['gpu-model.js', 'lists/clusters.js'], itemScripts: ['gpu-model.js', 'lists/clusters.js'],
    },
    // Features people are trying out, each with its service open on its page (lists/experimental.js). The ones that are code
    // (src/_data/experiments.js) are listed with them.
    experimental: {
      title: 'Experimental', one: 'experiment', store: 'experiments', thing: 'experiment',
      note: 'Features people in BOLD are trying out. They may change, break or go away.',
      about: 'Features people in BOLD are trying out, before they become part of BOLD.OS.',
      titled: { key: 'title', label: 'Name', max: 80 }, text: { key: 'summary', label: 'What it is', max: 600 },
      fields: [
        { key: 'tryUrl', label: 'Its address', type: 'url', https: true, hint: 'It opens on the experiment’s page. Leave it empty while it isn’t running.' },
        { key: 'aboutUrl', label: 'Read about it', type: 'url', https: true },
      ],
      scripts: ['lists/experimental.js'], itemScripts: ['lists/experimental.js'],
    },
    // Who the lab works with, and how papers acknowledge it (functions/partnerships-model.js). Members sign up to what funds them
    // (members/{email}.fundingSources: lists/partnerships.js), which projects' Acknowledgments read.
    partnerships: {
      title: 'Partnerships', one: 'partnership', store: 'partnerships', menu: 'none', changes: 'edit',
      note: 'Who we work with and what they contribute. Sign up to what funds you, and your papers&rsquo; acknowledgments include it.',
      about: 'Active, in-discussion, and inactive partnerships, and what each contributes to BOLD.',
      titled: { key: 'name', label: 'Name' }, text: { key: 'contribution', label: 'What they contribute', type: 'lines', max: 500, required: true },
      tabs: 'status', sort: 'status', mine: 'My funding',
      fields: [
        { key: 'status', label: 'Status', type: 'select', required: true, options: [['active', 'Active', 'ok'], ['discussion', 'In discussion', 'warn'], ['inactive', 'Inactive', 'off']] },
        { key: 'contributionType', label: 'Contribution type', type: 'select', filter: true, options: [['compute', 'Compute'], ['funding', 'Funding'], ['data', 'Data'], ['research', 'Research'], ['infrastructure', 'Infrastructure'], ['other', 'Other']] },
        { key: 'since', label: 'Since', hint: '2026, 2026-08 or 2026-08-01.', max: 20, pattern: /^\d{4}(-\d{2}(-\d{2})?)?$/, say: 'Since is YYYY, YYYY-MM or YYYY-MM-DD.' },
        { key: 'owner', label: 'BOLD lead', max: 120 },
        { key: 'contact', label: 'Partner contact', max: 160 },
        { key: 'url', label: 'Link', type: 'url', https: true, max: 500 },
        { key: 'notes', label: 'Notes', type: 'markdown' },
        { key: 'ackScope', label: 'Papers that acknowledge it', type: 'select', options: [['lab', 'Every paper'], ['project', 'Papers that used it (ticked on the project)'], ['person', 'The authors it funds (who sign up here)']] },
        { key: 'ackTemplate', label: 'Acknowledgment', type: 'lines', max: 1000, when: 'ackScope', required: true, code: true, hint: 'For the authors it funds, {names} is their names; {acknowledges} and {is_are} agree with them.' },
        { key: 'ackGrantId', label: 'Grant number', max: 80, when: 'ackScope' },
        { key: 'ackLatex', label: 'LaTeX', type: 'lines', max: 1200, when: 'ackScope', code: true, hint: 'Only if it differs, such as for a \\cite.' },
        { key: 'ackBibtex', label: 'BibTeX to cite', type: 'lines', max: 2000, when: 'ackScope', code: true },
      ],
      // `ack`, one map or null, is asked for as fields of its own.
      flat: function(x){
        var o = fill(x || {}), a = o.ack || {};
        if (!('ack' in o)) return o;
        delete o.ack;
        o.ackScope = a.scope || ''; o.ackTemplate = a.template || ''; o.ackGrantId = a.grantId || ''; o.ackLatex = a.latex || ''; o.ackBibtex = a.bibtex || '';
        return o;
      },
      refine: function(v){
        var r = model('./partnerships-model', 'BoldPartnerships').validatePartnership(fill(v, { ack: v.ackScope ? { scope: v.ackScope, template: v.ackTemplate, grantId: v.ackGrantId, latex: v.ackLatex, bibtex: v.ackBibtex } : null }));
        return r.ok ? { value: fill({ ack: null }, r.data) } : { error: r.error };
      },
      scripts: ['partnerships-model.js', 'lists/partnerships.js'], itemScripts: ['partnerships-model.js', 'lists/partnerships.js'],
    },
    // What people need from the lab: each opens a page of the site or an address, or is a page of its own, with a file to download.
    'service-desk': {
      title: 'Service desk', one: 'card', createLabel: 'Service desk card', store: 'serviceDesk', itemPage: 'service-desk-card.html', param: 'card', thing: 'desk-card', changes: 'staff', sort: 'order', all: 'Overview',
      note: 'Things you need from the lab, asked for and tracked here.', about: 'Tools for things you need from the lab.',
      titled: { key: 'title', label: 'Title', max: 80 }, text: { key: 'text', label: 'Description', type: 'lines', max: 300 },
      fields: [
        { key: 'href', label: 'Opens', hint: 'A page of the site (letters.html) or an address (https://…). Leave it empty for a page of its own.', max: 500, pattern: /^([a-z0-9-]+\.html([#?].*)?|https:\/\/.+)$/, say: 'It opens a page of the site (like letters.html) or starts with https://.' },
        { key: 'about', label: 'About', type: 'markdown', max: 20000, hint: 'What it is, how to use it, a preview.' },
        { key: 'file', label: 'File', type: 'file', hint: 'Up to 5 MB: .zip, .pdf, .tex, .sty, .bib, .txt, .md, .docx or .pptx. Only people signed in to BOLD.OS can download it.' },
      ],
      to: function(x){ return x.file && x.file.path ? '' : x.href || ''; },
      scripts: ['lists/service-desk.js'],
    },
    // Claude skills: what each does and when to use it, its instructions (SKILL.md) and its files. Its name is its folder's
    // (functions/index.js skillPackage serves it as a .zip).
    skills: {
      title: 'Agent skills', one: 'skill', plural: 'agent skills', createLabel: 'Agent skill', store: 'skills', idField: 'name', param: 'skill', thing: 'skill', menu: 'none', changes: 'review', tracked: true,
      note: 'Claude skills for BOLD work. Install one and Claude uses it whenever a task calls for it.', about: 'Claude skills for BOLD work.',
      ids: { label: 'Name', required: true, max: 64, pattern: /^(?!.*(anthropic|claude))[a-z0-9]+(-[a-z0-9]+)*$/, say: 'Its name is lowercase letters, numbers and single hyphens, without “claude” or “anthropic”, which Claude doesn’t accept.', hint: 'Its folder’s name, such as bold-presenting. It can’t be changed later.' },
      text: { key: 'description', label: 'Description', type: 'lines', max: 1024, required: true, pattern: /^[^<>]*$/, say: 'Claude doesn’t accept < or > in a description.', hint: 'What it does and when to use it: Claude reads only this to decide when to load it.' },
      search: ['title', 'description', 'name', 'body'],
      fields: [
        { key: 'body', label: 'Instructions (SKILL.md)', type: 'lines', max: 300000, rows: 18, code: true, exact: true, shown: false, hint: 'After its name and description. Point Claude to the other files by their path, such as assets/template.html: it opens them only when it needs them.' },
        { key: 'files', label: 'Other files', type: 'files', shown: false, hint: 'Text files only (Markdown, HTML, code, …).' },
      ],
      scripts: ['lists/skills.js'], itemScripts: ['skill-import.js', 'files-field.js', 'lists/skills.js'], styles: ['lists/skills'],
    },
    // The tools the lab adds for AI agents (functions/api-tools.js), listed with BOLD.OS's own, under how to connect one.
    tools: {
      title: 'MCP server', one: 'tool', createLabel: 'Agent tool', all: 'MCP server', store: 'agentTools', idField: 'name', param: 'tool', thing: 'tool', menu: 'none', changes: 'review', tracked: true, reviews: true,
      note: 'Claude Code, or any agent that speaks MCP, reads BOLD.OS as you and, once a PI or admin approves, acts for you. Its tools are below: BOLD.OS&rsquo;s own, and those the lab adds.',
      about: 'BOLD.OS’s MCP server: how to connect an agent, and its tools.',
      ids: { label: 'Name', required: true, max: 41, pattern: /^[a-z][a-z0-9_]{2,40}$/, say: 'Its name is lowercase letters, digits and _, 3 to 41 characters.', hint: 'How agents call it, such as overdue_letters. It can’t be changed later.' },
      text: { key: 'description', label: 'Description', type: 'lines', max: 1500, required: true, hint: 'What it does and when to use it: agents read only this to decide.' },
      search: ['title', 'description', 'name'],
      fields: [
        { key: 'acting', label: 'It acts: it writes, or calls the site’s functions (only tokens allowed to act get it)', type: 'check', shown: false },
        { key: 'input', label: 'Inputs', type: 'json', rows: 5, shown: false, hint: 'JSON: { name: { type, description, required } }.' },
        { key: 'code', label: 'Code', type: 'lines', max: 50000, rows: 18, code: true, exact: true, required: true, hint: 'The body of an async function (input, bold) returning JSON. It runs in a sandbox as whoever calls it, under the site’s rules: bold.read(path), bold.query(collection, { where, orderBy, limit, group }), and for a tool that acts bold.write(op, path, data) and bold.call(name, data).' },
      ],
      scripts: ['lists/tools.js'], itemScripts: ['lists/tools.js'], styles: ['lists/skills'],
    },
    // The servers of the clusters we run, each with its live numbers (lists/gpu-servers.js), reached from their cluster.
    'gpu-servers': {
      title: 'GPU servers', one: 'server', createLabel: 'GPU server', store: 'gpuServers', itemPage: 'gpu-server.html', thing: 'gpu', menu: 'none', changes: 'edit',
      nav: 'clusters.html', within: 'cluster',
      about: 'Live status and available capacity across the lab’s GPU servers.',
      ids: { label: 'Server ID', hint: 'What its reporter sends (--server-id): lowercase letters, digits and hyphens. Made from its name if left empty.', max: 63 },
      titled: { key: 'name', label: 'Name', max: 80 }, text: { key: 'notes', label: 'Notes', max: 5000, hint: 'How to get on it, quotas, quirks.' },
      tabs: [['issues', 'Issues'], ['available', 'Available'], ['overloaded', 'Overloaded'], ['offline', 'Offline']],
      fields: [
        { key: 'cluster', label: 'Cluster', type: 'item', of: 'clusters' },
        { key: 'gpuModel', label: 'GPU model', required: true, max: 80, filter: true, hint: 'Such as NVIDIA H100 80GB.' },
        { key: 'location', label: 'Location', max: 120 },
        { key: 'hostname', label: 'Hostname', max: 160 },
        { key: 'expectedGpus', label: 'GPUs', type: 'number', whole: true, min: 1, max: 64, initial: 8, required: true },
        { key: 'vramPerGpuGb', label: 'VRAM per GPU (GB)', type: 'number', min: 0, max: 2048, hint: 'Until its first heartbeat says.' },
        { key: 'staleMinutes', label: 'Offline after (minutes)', type: 'number', whole: true, min: 1, max: 1440, initial: 10, hint: 'With no heartbeat for this long.' },
        { key: 'overloadPct', label: 'Overloaded at (%)', type: 'number', whole: true, min: 50, max: 100, initial: 90, hint: 'Its average GPU use or VRAM.' },
        { key: 'maintenance', label: 'In maintenance', type: 'check' },
        { key: 'maintenanceNote', label: 'Maintenance note', max: 300, when: 'maintenance', hint: 'Why, and until when.' },
      ],
      refine: function(v){ var r = model('./gpu-model', 'BoldGpuServers').validateServer(fill(v, { id: 'x' })); return r.ok ? { value: r.data } : { error: r.error }; },
      scripts: ['gpu-model.js', 'lists/gpu-servers.js'], itemScripts: ['gpu-model.js', 'lists/gpu-servers.js'], styles: ['lists/gpu-servers'],
    },
  };

  var PROBATION_DAYS = 7;
  // Pure: whether item x is on probation at `now`: its days have started (one that's hidden waits for its release) and aren't over.
  function onProbation(x, now){ return !!(x && x.probation && x.probation.until && x.probation.until > now); }

  // A module of the server's and the pages' that a list's `refine` uses, read when it's needed.
  function model(file, name){ return typeof module === 'object' && module.exports ? require(file) : self[name]; }

  var TYPES = ['text', 'lines', 'file', 'markdown', 'url', 'number', 'date', 'select', 'check', 'person', 'project', 'item', 'files', 'json'];
  var MAX = { text: 300, lines: 2000, markdown: 10000, url: 1000 };
  function slugify(s){
    return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '');
  }
  function an(word){ return (/^[aeiou]/i.test(word) ? 'an ' : 'a ') + word; }

  // A row of LISTS with what it leaves out filled in; throws if it can't work.
  function complete(key, d){
    if (!/^[a-z][a-z0-9-]{1,40}$/.test(key)) throw new Error('A list’s key is lowercase letters, digits and hyphens: ' + key);
    if (!d.title || !d.one) throw new Error(key + ' needs a title and what one is called (one).');
    var own = !d.stores;   // its items' pages are the shared one (pages/list-item.js)
    var out = {};
    Object.keys(d).forEach(function(k){ out[k] = d[k]; });
    out.key = key; out.own = own;
    out.area = d.area || key;
    out.page = d.page || key + '.html';
    out.menu = d.menu || 'items';
    out.sort = d.sort || 'title';
    out.scripts = d.scripts || [];
    out.styles = d.styles || [];
    out.itemScripts = d.itemScripts || [];
    out.flat = d.flat || function(x){ return x; };
    out.note = d.note || '';
    out.plural = d.plural || d.one + 's';
    out.about = d.about || String(out.note).replace(/<[^>]*>/g, '') || d.title + ' at BOLD.';
    if (own && !d.store && out.area !== key) throw new Error(key + ': a list with the shared pages is its own page in Who can do what (firestore.rules).');
    if (own) {
      if (['owner', 'edit', 'staff', 'review', 'own'].indexOf(d.changes || 'owner') < 0) throw new Error(key + ': changes is owner, own, edit, staff or review.');
      out.changes = d.changes || 'owner';
      out.thing = d.thing || key;
      out.titled = fill({ key: 'title', label: 'Title', type: 'text', required: true, max: 120 }, d.titled);
      out.text = fill({ key: 'description', label: 'Description', type: 'markdown' }, d.text);
      out.fields = (d.fields || []).map(function(f){
        var t = f.type || 'text';
        if (!/^[a-z][A-Za-z0-9]{0,30}$/.test(f.key || '') || RESERVED.indexOf(f.key) >= 0) throw new Error(key + ': a field can’t be called “' + f.key + '”.');
        if (TYPES.indexOf(t) < 0) throw new Error(key + ': ' + f.key + ' can’t be ' + t + ' (' + TYPES.join(', ') + ').');
        if (t === 'select' && !(f.options || []).length) throw new Error(key + ': ' + f.key + ' needs its options.');
        var o = {}; Object.keys(f).forEach(function(k){ o[k] = f[k]; });
        o.type = t; o.label = f.label || f.key;
        return o;
      });
      out.itemPage = d.itemPage || slugify(d.one) + '.html';
      // Every field, the two all items have first; but a file, which is saved by itself (functions/item-files.js).
      out.asked = [out.titled, out.text].concat(out.fields.filter(function(f){ return f.type !== 'file'; }));
      var keys = out.asked.map(function(f){ return f.key; });
      keys.forEach(function(k, i){ if (keys.indexOf(k) !== i) throw new Error(key + ': two fields are called ' + k + '.'); });
      if (d.within && !out.fields.some(function(f){ return f.key === d.within && f.type === 'item'; })) throw new Error(key + ': ' + d.within + ' isn’t an item of another list.');
      [typeof out.tabs === 'string' && out.tabs, ['title', 'added', 'order'].indexOf(out.sort) < 0 && out.sort].forEach(function(k){
        if (k && !out.fields.some(function(f){ return f.key === k && f.type === 'select'; })) throw new Error(key + ': ' + k + ' isn’t one of its selects.');
      });
      if (out.itemPage === out.page) throw new Error(key + ': the list and one item need different pages.');
      out.stores = [{ store: d.store || 'list_' + key, id: d.idField || (d.store ? '' : 'id'), name: out.titled.key, text: out.text.key, one: d.one, open: out.itemPage + '?' + (d.param || 'id') + '=', to: d.to }];
      out.add = out.itemPage + '?new';
    }
    out.search = d.search || (out.asked || []).filter(function(f){ return ['text', 'lines', 'markdown', 'select'].indexOf(f.type) >= 0; }).map(function(f){ return f.key; });
    return out;
  }
  function fill(a, b){ var o = {}; [a, b || {}].forEach(function(x){ Object.keys(x).forEach(function(k){ o[k] = x[k]; }); }); return o; }
  function kind(d, s){
    var k = complete(d.key, fill(s, { title: d.title, page: d.page, area: d.area, itemPage: s.open.split('?')[0], param: s.open.split('?')[1].replace('=', ''), idField: s.id, plural: d.plural, menu: 'none' }));
    k.stores = [fill(s, { name: k.titled.key, text: k.text.key })];
    return k;
  }
  // What an item's document has besides its fields.
  var RESERVED = ['id', 'title', 'description', 'order', 'probation', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy', 'changeNote', 'proposedBy'];

  // Every list, described in full. `rows`: LISTS, or others (the tests').
  function make(rows){
    var all = Object.keys(rows).map(function(k){ return complete(k, rows[k]); }), stores = {};
    all.forEach(function(d){ d.stores.forEach(function(s){ if (stores[s.store]) throw new Error(s.store + ' is in two lists.'); stores[s.store] = { def: d, store: s }; }); });
    // Each kind of a list of several: that list, with what's the kind's own.
    all.forEach(function(d){ if (!d.own) d.stores.forEach(function(s){ if (s.fields) stores[s.store].def = kind(d, s); }); });
    var api = {
      all: all,
      get: function(key){ return all.filter(function(d){ return d.key === key; })[0] || null; },
      // A Firestore collection → { def, store }, or null if it isn't a list's.
      of: function(store){ return Object.prototype.hasOwnProperty.call(stores, store) ? stores[store] : null; },
      stores: Object.keys(stores),
      make: make, slugify: slugify, an: an, check: check, checkEvent: checkEvent, checkGuide: checkGuide,
      PROBATION_DAYS: PROBATION_DAYS, onProbation: onProbation,
    };
    return api;
  }

  var DAY = /^\d{4}-\d{2}-\d{2}$/;
  function isDay(s){ return DAY.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s; }
  function unknown(after, known){ return Object.keys(after).filter(function(k){ return known.indexOf(k) < 0; })[0]; }

  // Pure: an item of list `def` as given, checked → { value: every field of it } or { error }.
  function check(def, after){
    after = after && typeof after === 'object' && !Array.isArray(after) ? after : {};
    after = def.flat(after);
    var bad = unknown(after, def.asked.map(function(f){ return f.key; }));
    if (bad) return { error: cap(an(def.one)) + ' has no “' + bad + '”.' };
    var v = {};
    for (var i = 0; i < def.asked.length; i++) {
      var f = def.asked[i], x = after[f.key];
      if (f.when && !after[f.when]) { v[f.key] = f.type === 'check' ? false : f.type === 'number' ? null : ''; continue; }
      if (f.type === 'check') { v[f.key] = x === true; continue; }
      if (f.type === 'number') {
        if (x === undefined || x === null || x === '') { if (f.required) return { error: f.label + ' is needed.' }; v[f.key] = null; continue; }
        if (!isFinite(Number(x))) return { error: f.label + ' is a number.' };
        x = Number(x);
        if (f.whole) x = Math.round(x);
        if ((f.min !== undefined && x < f.min) || (f.max !== undefined && x > f.max)) return { error: f.label + ' is between ' + f.min + ' and ' + f.max + '.' };
        v[f.key] = x; continue;
      }
      if (f.type === 'files' || f.type === 'json') {
        var r = f.type === 'files' ? checkFiles(x) : checkJson(f, x);
        if (r.error) return r;
        v[f.key] = r.value; continue;
      }
      x = String(x === undefined || x === null ? '' : x);
      if (!f.exact) x = x.trim();
      if (!x.trim() && f.required) return { error: f === def.titled ? 'Give it a ' + f.label.toLowerCase() + '.' : f.label + ' is needed.' };
      var max = f.max || MAX[f.type] || 300;
      if (x.length > max) return { error: 'Keep ' + f.label + ' under ' + max + ' characters.' };
      if (x && f.type === 'url' && !(f.https ? /^https:\/\/[^\s]+$/ : /^https?:\/\/[^\s]+$/).test(x)) return { error: f.label + ' starts with https://.' };
      if (x && f.pattern && !f.pattern.test(x)) return { error: f.say };
      if (x && f.type === 'date' && !isDay(x)) return { error: f.label + ' is a date.' };
      if (x && (f.type === 'person' || f.type === 'project' || f.type === 'item') && !/^[A-Za-z0-9_-]{1,80}$/.test(x)) return { error: f.label + ': choose one from the list.' };
      if (x && f.type === 'select' && f.options.map(optionKey).indexOf(x) < 0) return { error: f.label + ': choose one of its options.' };
      v[f.key] = x;
    }
    return def.refine ? def.refine(v) : { value: v };
  }
  // Text files kept with an item (a skill's), each at a path of its own.
  function checkFiles(list){
    var out = [], seen = {};
    if (list === undefined || list === null || list === '') list = [];
    if (!Array.isArray(list)) return { error: 'Its files are a list.' };
    for (var i = 0; i < list.length; i++) {
      var path = String((list[i] || {}).path || '').trim().replace(/^\.?\/+/, '');
      if (!path) return { error: 'Give every file a path.' };
      if (path.split('/').some(function(p){ return !p || p === '.' || p === '..'; }) || /\\/.test(path)) return { error: 'A path like ' + path + ' won’t work; use folders/and/a-name.ext.' };
      if (seen[path]) return { error: 'There are two files called ' + path + '.' };
      seen[path] = true; out.push({ path: path, content: String(list[i].content || '') });
    }
    return { value: out };
  }
  function checkJson(f, x){
    if (typeof x === 'string') { try { x = JSON.parse(x.trim() || '{}'); } catch (e){ return { error: f.label + ' isn’t valid JSON.' }; } }
    x = x === undefined || x === null ? {} : x;
    return typeof x !== 'object' || Array.isArray(x) ? { error: f.label + ' is an object: { name: { … } }.' } : { value: x };
  }
  function optionKey(o){ return Array.isArray(o) ? o[0] : o; }
  function cap(s){ return s.charAt(0).toUpperCase() + s.slice(1); }

  // Pure: a one-off event as given → { value } or { error } (events/{slug}; it's made hidden, for whoever added it to release).
  var VISIBLE = ['public', 'everyone', 'associate', 'internal', 'staff', 'exec'];
  function checkEvent(after){
    after = after || {};
    var bad = unknown(after, ['title', 'startDate', 'endDate', 'place', 'description', 'inviteGroup', 'visibleTo']);
    if (bad) return { error: 'An event has no “' + bad + '”.' };
    var v = { title: String(after.title || '').trim(), startDate: String(after.startDate || ''), endDate: String(after.endDate || after.startDate || ''),
      place: String(after.place || '').trim(), description: String(after.description || '').trim(), inviteGroup: after.inviteGroup || 'none', visibleTo: after.visibleTo || 'internal' };
    if (!v.title) return { error: 'Give it a title.' };
    if (v.title.length > 120) return { error: 'Keep the title under 120 characters.' };
    if (!isDay(v.startDate)) return { error: 'Set when it starts.' };
    if (!isDay(v.endDate) || v.endDate < v.startDate) return { error: 'It has to end on or after the day it starts.' };
    if (v.place.length > 200) return { error: 'Keep the place under 200 characters.' };
    if (v.description.length > 5000) return { error: 'Keep the description under 5000 characters.' };
    if (['none'].concat(VISIBLE.slice(1)).indexOf(v.inviteGroup) < 0) return { error: 'Choose which group is invited.' };
    if (VISIBLE.indexOf(v.visibleTo) < 0) return { error: 'Choose who can see it.' };
    return { value: v };
  }
  // Pure: a new guide as given, its first parts with it → { value } or { error }.
  function checkGuide(after){
    after = after || {};
    var bad = unknown(after, ['title', 'description', 'parts']);
    if (bad) return { error: 'A guide has no “' + bad + '”.' };
    var v = { title: String(after.title || '').trim(), description: String(after.description || '').trim(), parts: [] }, ids = {};
    if (!v.title) return { error: 'Give the guide a title.' };
    if (v.title.length > 200) return { error: 'Keep the title under 200 characters.' };
    var list = after.parts === undefined ? [] : after.parts;
    if (!Array.isArray(list) || list.length > 50) return { error: 'A guide starts with up to 50 parts.' };
    for (var i = 0; i < list.length; i++) {
      var p = list[i] || {}, o = { id: String(p.id || ''), title: String(p.title || '').trim(), body: String(p.body || '') };
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(o.id) || ids[o.id]) return { error: 'Each part needs an id of its own.' };
      if (!o.title || !o.body.trim()) return { error: 'Each part needs a title and its text.' };
      if (p.section) o.section = String(p.section);
      ids[o.id] = true; v.parts.push(o);
    }
    return { value: v };
  }

  return make(LISTS);
});
