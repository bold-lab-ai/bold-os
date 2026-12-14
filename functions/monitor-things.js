// The monitor's things (who consumes what): one file for the server (functions/monitor.js) and the pages
// (assets/js/monitor-things.js, copied there by eleventy.config.js). Plain ES5, no dependencies:
// BoldThings in a page, require('./monitor-things') in functions.
//
// A thing is '<type>:<id>', or a part of one, '<type>:<id>#<part>'. A new kind of content is a row in
// TYPES (and, if it has its own page, in pageThing); a new page needs nothing: it's 'page:<file>'.
(function(root, make){
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.BoldThings = make();
})(typeof self !== 'undefined' ? self : this, function(){
  'use strict';
  var q = encodeURIComponent;
  function to(page, param){ return function(id){ return page + '?' + param + '=' + q(id); }; }

  // label: its name in lists. area: who sees its numbers (Who can see what; 'site': everyone signed in).
  // docs: where it lives, the first that's there (none: nothing to check it against). href: its page.
  // viewsOnly: only its views are counted. countOnly: and never whose (someone's profile, an offer, a notification). parts: its views are counted by its
  // parts on screen, not by its page being open (a conversation, which may be private).
  var TYPES = {
    project: { label: 'Projects', area: 'projects', docs: ['projects', 'projectWorkspaces', 'projectTitles'],
      href: function(id, d){ return 'project.html#id=' + q((d && d.cardId) || id) + (d && d.boardId ? '&board=' + q(d.boardId) : ''); } },
    paper: { label: 'Papers in review', area: 'ml-cycle',
      href: function(id){ var s = id.split('/'); return 'audit-board.html#board=' + q(s[0]) + '&card=' + q(s[1] || ''); } },
    problem: { label: 'Problems', area: 'problem-bank', docs: ['problemBank'], href: to('problem.html', 'problem') },
    benchmark: { label: 'Verifiers', area: 'problem-bank', docs: ['benchmarks'],
      href: function(id, d){ return d && d.problem_id ? 'problem.html?problem=' + q(d.problem_id) + '#tab=releases&release=' + q(id) : 'problems.html'; } },
    gpu: { label: 'GPU servers', area: 'gpu-servers', docs: ['gpuServers'], viewsOnly: true, href: function(id){ return 'gpu-server.html?id=' + q(id); } },
    handbook: { label: 'BOLDiquette', area: 'boldiquette', docs: ['handbook'], href: function(id, d, part){ return 'boldiquette.html' + (part ? '#' + part : ''); } },
    guide: { label: 'How to', area: 'guides', docs: ['guides'], href: function(id, d, part){
      return (id === 'get-started-at-bold' ? 'get-started.html' : id === 'bold-llm' ? 'bold-llm.html' : 'guide.html?guide=' + q(id)) + (part ? '#' + part : ''); } },
    change: { label: 'Proposed changes', area: 'guides', docs: ['branches'], href: to('proposal.html', 'b') },
    skill: { label: 'Agent skills', area: 'skills', docs: ['skills'], href: to('skill.html', 'skill') },
    tool: { label: 'Agent tools', area: 'tools', docs: ['agentTools'], href: to('tool.html', 'tool') },
    event: { label: 'Events', area: 'events', docs: ['events'], href: function(id, d){ return d && /^[a-z0-9-]+\.html$/.test(d.page || '') ? d.page + '?edition=' + q(id) : 'event.html?event=' + q(id); } },
    series: { label: 'Event series', area: 'events', docs: ['eventSeries'], href: to('series.html', 'series') },
    session: { label: 'Sessions', area: 'events', docs: ['collabWeekSessions'], href: to('session.html', 'session') },
    talk: { label: 'Talks', area: 'events', docs: ['collabWeekTalks'], href: to('talk.html', 'talk') },
    conversation: { label: 'Conversations', area: 'conversations', docs: ['conversations'], parts: true,
      href: function(id, d, part){ return 'conversations.html#post=' + q(id) + (part ? '&' + part : ''); } },
    topic: { label: 'Topics', area: 'conversations', docs: ['conversationTopics'], href: function(id){ return 'conversations.html#topic=' + q(id); } },
    person: { label: 'People', area: 'people', docs: ['people'], viewsOnly: true, countOnly: true, href: to('person.html', 'id') },
    offer: { label: 'Introduction offers', area: 'service-desk', docs: ['introOffers'], viewsOnly: true, countOnly: true, href: function(id){ return 'introductions.html#o-' + q(id); } },
    'desk-card': { label: 'Service desk cards', area: 'service-desk', docs: ['serviceDesk'], href: to('service-desk-card.html', 'card') },
    experiment: { label: 'Experiments', area: 'experimental', docs: ['experiments'], href: to('experiment.html', 'id') },
    notification: { label: 'Notifications', area: 'site', viewsOnly: true, countOnly: true, href: function(){ return 'notifications.html'; } },
    page: { label: 'Pages', area: 'site', href: function(id, d, part){ return (/\.html$/.test(id) ? id : 'index.html') + (part ? '#' + part : ''); } }
  };

  // The lists with the shared pages (functions/collections.js): each item counted as any other thing.
  var lists = (typeof module === 'object' && module.exports ? require('./collections') : (typeof self !== 'undefined' && self.BoldCollections) || { all: [] }).all.filter(function(d){ return d.own; });
  lists.forEach(function(d){ TYPES[d.key] = { label: d.title, area: d.area, docs: [d.stores[0].store], href: to(d.itemPage, 'id') }; });

  // What someone did with a thing, as its list says it ("Ana: copied it").
  var DID = {
    copied: 'copied it', file: 'opened its files', slides: 'opened its slides', notes: 'opened its notes', code: 'opened its code',
    recording: 'opened its recording', paper: 'opened its paper', link: 'opened a link on it', agent: 'through their agent',
    reviewed: 'reviewed it', commented: 'commented on it', replied: 'replied to it', read: 'marked it as read', decided: 'decided on it',
    explores: 'explores it', 'part-of': 'is part of it', presented: 'presented at it', subscribed: 'subscribed to it', asked: 'asked Sofya'
  };
  // The ones a browser may say happened; the server works out the rest.
  var BROWSER_DID = ['copied', 'file', 'slides', 'notes', 'code', 'recording', 'paper', 'link'];

  // Never monitored: what's private, only yours, or a form; an agent or a person reading these isn't
  // anyone's business, and even a count would give something away.
  var NEVER = ['letters.html', 'join.html', 'join-requests.html', 'requests.html', 'group-request.html', 'settings.html', 'profile.html',
    'problem-new.html', 'meeting-new.html', 'projects-register.html', 'event-collaboration-week-propose.html', 'onboarding.html', 'used.html', '404.html'];

  // Pages of one kind of content: the type, and the parameter that says which.
  var BY_PARAM = { 'gpu-server.html': ['gpu', 'id'], 'problem.html': ['problem', 'problem'], 'skill.html': ['skill', 'skill'], 'tool.html': ['tool', 'tool'],
    'event.html': ['event', 'event'], 'series.html': ['series', 'series'], 'session.html': ['session', 'session'], 'talk.html': ['talk', 'talk'],
    'guide.html': ['guide', 'guide'], 'proposal.html': ['change', 'b'], 'person.html': ['person', 'id'],
    'service-desk-card.html': ['desk-card', 'card'], 'experiment.html': ['experiment', 'id'] };
  lists.forEach(function(d){ BY_PARAM[d.itemPage] = [d.key, 'id']; });
  function param(s, name){
    var m = new RegExp('[?#&]' + name + '=([^&#]+)').exec(s || '');
    try { return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : ''; } catch (e){ return ''; }
  }

  // Pure: a link to this site → the thing it points at (its page or item, as pageThing works the
  // address out), or '' for a link elsewhere (or not a link). `hosts`: the hosts that count as this
  // site — the page's own, and the site's public one: the links are kept with the public address,
  // even from the local site.
  function hrefThing(href, hosts){
    var u;
    try { u = new URL(String(href || '')); } catch (e){ return ''; }
    for (var i = 0; i < (hosts || []).length; i++) if (u.host === hosts[i]) return pageThing(u.pathname, u.search, u.hash);
    return '';
  }

  // Pure: an address → its page's thing, or '' for one that's never monitored (or a form for a new thing).
  function pageThing(pathname, search, hash){
    var file = String(pathname || '').split('/').pop() || 'index.html', t = '';
    if (!/\.html$/.test(file)) file += '.html';   // GitHub Pages serves both
    if (NEVER.indexOf(file) >= 0) return '';
    if (file === 'boldiquette.html') t = 'handbook:boldiquette';
    else if (file === 'get-started.html') t = 'guide:get-started-at-bold';
    else if (file === 'project.html') t = param(hash, 'id') ? 'project:' + param(hash, 'id') : '';
    else if (file === 'audit-board.html' && param(hash, 'board') && param(hash, 'card')) t = 'paper:' + param(hash, 'board') + '/' + param(hash, 'card');
    else if (file === 'conversations.html' && param(hash, 'post')) t = 'conversation:' + param(hash, 'post');
    else if (file === 'conversations.html' && param(hash, 'topic')) t = 'topic:' + param(hash, 'topic');
    else if (/^event-/.test(file) && param(search, 'edition')) t = 'event:' + param(search, 'edition');
    else if (BY_PARAM[file]) t = param(search, BY_PARAM[file][1]) ? BY_PARAM[file][0] + ':' + param(search, BY_PARAM[file][1]) : '';
    else t = 'page:' + file;
    return valid(t) ? t : '';
  }

  // Pure: '<type>:<id>#<part>' → { type, id, part, key } (key: the thing as a document's id), or null.
  function parse(thing){
    var m = /^([a-z-]+):([^#\s]{1,160})(?:#(\S{1,100}))?$/.exec(String(thing || ''));
    if (!m || !Object.prototype.hasOwnProperty.call(TYPES, m[1])) return null;
    if (m[1] === 'page' && !/^[a-z0-9-]+(\.html)?$/.test(m[2])) return null;
    if (m[2].indexOf('/') >= 0 && !(m[1] === 'paper' && /^[^\/]+\/[^\/]+$/.test(m[2]))) return null;
    if (/^\.+$/.test(m[2])) return null;
    return { type: m[1], id: m[2], part: m[3] || '', key: q(thing) };
  }
  function valid(thing){ return !!parse(thing); }
  function areaOf(thing){ var p = parse(thing); return p ? TYPES[p.type].area : ''; }

  // Pure: what opening a link is, from where it goes; '' for one of the site's own pages.
  function linkKind(href, host){
    var m = /^https?:\/\/([^\/?#]+)([^?#]*)/.exec(href || '');
    if (!m || m[1] === host) return '';
    var h = m[1].replace(/^www\./, ''), p = m[2];
    if (h === 'docs.google.com') return /^\/presentation/.test(p) ? 'slides' : /^\/document/.test(p) ? 'notes' : 'link';
    if (/(^|\.)github\.com$/.test(h) || h === 'huggingface.co' || h === 'gitlab.com') return 'code';
    if (/(^|\.)(youtube\.com|youtu\.be|vimeo\.com|loom\.com)$/.test(h)) return 'recording';
    if (/(^|\.)(arxiv\.org|openreview\.net|overleaf\.com)$/.test(h)) return 'paper';
    return 'link';
  }

  // The hovers. Who counts: never whoever made it.
  function viewedTip(type){ return 'How many people had this on their screen for at least 10 seconds. ' + (TYPES[type] && TYPES[type].countOnly ? 'Never who.' : 'Click to see who.') + ' Whoever made it isn’t counted.'; }
  function usedTip(type){
    var how = { project: 'opened its code, slides or notes, reviewed or commented on it, or built on it', problem: 'explores it in a project, or opened it through an agent',
      skill: 'copied its install command, opened its files or ran it through an agent', tool: 'ran it through an agent', handbook: 'marked it as read, commented on it or opened it through an agent',
      guide: 'commented on it, marked it as read or opened it through an agent', conversation: 'replied to it', event: 'presented at it or opened a link on it',
      talk: 'opened its slides or recording', session: 'opened its slides or a link on it', paper: 'reviewed it or opened a link on it', change: 'accepted or declined it' }[type]
      || 'did something with it: copied it, opened a link on it, or opened it through an agent';
    return 'How many people and projects ' + how.replace(/^explores/, 'explored') + '. Click to see who. Whoever made it isn’t counted.';
  }

  return { TYPES: TYPES, DID: DID, BROWSER_DID: BROWSER_DID, NEVER: NEVER, pageThing: pageThing, hrefThing: hrefThing, parse: parse, valid: valid, areaOf: areaOf,
    linkKind: linkKind, viewedTip: viewedTip, usedTip: usedTip };
});
