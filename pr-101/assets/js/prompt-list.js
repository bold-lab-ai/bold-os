// What Jude is told, prompt by prompt (2026-12-18): Jude › Prompts (prompts.html) lists them, each with its page
// (prompt.html?prompt=<key>). Their words are content: each is a skill (skills/<key>: its `body`), changed on a branch
// of the site as any skill, with its history; functions/prompts.js reads them from there. Here, for each: what it's
// for, the gaps BOLD.OS fills in (`gaps`, {{name}} in the text) and those it can't do without (`needs`).
// One file for the server (prompts.js, branches.js) and the pages (assets/js/prompt-list.js, copied there by
// eleventy.config.js). Plain functions, no DOM or Firebase: BoldPrompts in a page.
//
// In a prompt: {{name}} is filled in; {{#name}}…{{/name}} is there only if name is (true, or not empty), {{^name}}…{{/name}}
// only if it isn't. A line with one of these tags alone leaves no line behind. What's filled in is never read again
// for gaps, so what people write can't add to a prompt.
(function(root, make){
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.BoldPrompts = make();
})(typeof self !== 'undefined' ? self : this, function(){
  'use strict';

  var MAX = 40000;
  var SHAPE = 'The JSON they must answer with, which the page reads.';
  var LIST = [
    { key: 'home-letter', group: 'Home page', title: 'The home letter', what: 'Writes everyone’s letter for the home page, each morning.', plain: true },
    { key: 'talking-to-bold', group: 'Home page', title: 'Talking to Jude', what: 'Answers on the home page. What Jude knows, and Jude’s tools, are added after it.', plain: true },
    { key: 'sofya-report', group: 'Home page', title: 'Reporting a bug or asking for a feature', what: 'Added to Talking to Jude while someone reports a bug or asks for a feature.',
      gaps: { bug: 'Whether it’s a bug; a feature request otherwise.' }, needs: [] },
    { key: 'sofya-report-card', group: 'Home page', title: 'The card for a bug or a feature', what: 'Turns that conversation into a card for BOLD OS’s board.',
      gaps: { bug: 'Whether it’s a bug; a feature request otherwise.', answer_shape: SHAPE }, needs: ['answer_shape'] },
    { key: 'sofya-knowledge', group: 'Everywhere people talk to Jude', title: 'What Jude knows', what: 'How they speak about BOLD, and when they give their opinion: on the home page and where they’re tagged.', gaps: {}, needs: [] },
    { key: 'sofya-tools', group: 'Everywhere people talk to Jude', title: 'Jude’s tools', what: 'How they look things up, and ask before they change anything: wherever people talk to them.',
      gaps: { person: 'Who they’re talking to.' }, needs: ['person'] },
    { key: 'sofya-tagged', group: 'Everywhere people talk to Jude', title: 'When Jude’s tagged', what: 'Answers in a conversation, a comment or a card where someone tagged them. Claude, GPT and Gemini are told this too.',
      gaps: { agent: 'Which agent it is.', person: 'Who tagged them.', where: 'Where: a conversation, a comment, a card.', replied: 'Whether they replied to them, rather than tagged them.', short: 'Whether the answer has to be short, plain text.',
        outside: 'Whether it’s an agent from outside BOLD, which can only answer.', knowledge: 'What Jude knows, the prompt.', tools: 'Jude’s tools, the prompt.' }, needs: ['agent', 'person', 'where', 'knowledge', 'tools'] },
    { key: 'sofya-one-liner', group: 'Projects and problems', title: 'A project’s headline', what: 'Proposes the headline of a project that has none, and talks it through on the project’s page.',
      gaps: { project: 'The project’s title and pitch, and its headline now.', talking: 'Whether they’re in conversation; proposing one by themselves otherwise.', has_one: 'Whether the project has one already.', max_characters: 'The longest it can be.', answer_shape: SHAPE },
      needs: ['project', 'answer_shape'] },
    { key: 'sofya-scout-search', group: 'Projects and problems', title: 'Scouting: the searches', what: 'Writes the searches for Scout for baselines and Scout for related work, on a project’s Research tab: the server runs them on arXiv and OpenReview.',
      gaps: { kind: 'What it’s looking for: baselines, or related work.', project: 'The project’s title, headline, pitch and problem.', have: 'The papers it lists already.', max_queries: 'How many searches at most.', answer_shape: SHAPE },
      needs: ['kind', 'project', 'answer_shape'] },
    { key: 'sofya-scout-pick', group: 'Projects and problems', title: 'Scouting: the picks', what: 'Picks the best of what the searches returned, each with why: suggestions the person adds or not.',
      gaps: { kind: 'What it’s looking for: baselines, or related work.', project: 'The project’s title, headline, pitch and problem.', have: 'The papers it lists already.', results: 'What the searches returned, numbered.', max_picks: 'How many at most.', answer_shape: SHAPE },
      needs: ['kind', 'project', 'results', 'answer_shape'] },
    { key: 'sofya-project', group: 'Projects and problems', title: 'Proposing a project', what: 'Helps someone propose a project, by conversation.',
      gaps: { stepping_stone: 'Whether it’s a stepping stone.', pan_project: 'Whether it’s a pan-project.', moonshot: 'Whether it’s a moonshot.', northstar: 'Whether it’s a northstar.', has_problem: 'Whether it works on an open problem.',
        above: 'What it can be part of: moonshots or northstars.', pitch_parts: 'The five parts of a pitch, with their lengths, as the form has them.', answer_shape: SHAPE, lab: 'What it can link to: moonshots or northstars, open problems, and the lab’s keywords.' },
      needs: ['pitch_parts', 'answer_shape', 'lab'] },
    { key: 'sofya-pitch', group: 'Projects and problems', title: 'Writing a project’s pitch', what: 'Helps write the pitch of a project that only has an abstract.',
      gaps: { has_abstract: 'Whether the project has an abstract to start from.', pitch_parts: 'The five parts of a pitch, with their lengths, as the form has them.', answer_shape: SHAPE, project: 'The project’s title and abstract.' },
      needs: ['pitch_parts', 'answer_shape', 'project'] },
    { key: 'sofya-problem', group: 'Projects and problems', title: 'Adding a problem', what: 'Helps someone add an open problem to the Problem Bank, by conversation.',
      gaps: { answer_shape: SHAPE, objectives: 'The northstars and moonshots.', problems: 'The problems already there.', projects: 'The projects.' }, needs: ['answer_shape', 'objectives', 'problems', 'projects'] },
    { key: 'sofya-event', group: 'Events', title: 'Events from Slack', what: 'Reads an announcement with /event in Slack: its title, days, place, description, agenda and series — and a reply in its thread’s agenda.',
      gaps: { answer_shape: SHAPE, today: 'Today, in London.', series: 'The lab’s recurring events, by id and title.', agenda_mode: 'A reply in the event’s thread, rather than the announcement.', agenda_shape: 'The JSON of a reply’s agenda.' },
      needs: ['answer_shape', 'today', 'series', 'agenda_shape'] },
    { key: 'sofya-build', group: 'Building BOLD.OS', title: 'Building a card', what: 'Builds a change to BOLD.OS from a card, with the people who asked for it.', gaps: {}, needs: [] },
    { key: 'sofya-unprompted', group: 'Experiments', title: 'Unprompted Replies', what: 'Decides whether to speak when nobody asked.', gaps: {}, needs: [],
      locked: 'It stays as it is while Jude’s decisions are voted on, or the votes wouldn’t be on the same thing.' }
  ];
  function of(key){ return LIST.filter(function(p){ return p.key === key; })[0] || null; }

  var TAG = /\{\{\s*([#^\/]?)\s*([A-Za-z0-9_]+)\s*\}\}/g;
  // The text's tags, read: a tree of strings, gaps and blocks; throws, in words, when a block isn't closed.
  function parse(text){
    // A block's tag alone on its line: the line goes with it.
    text = String(text || '').replace(/(^|\n)[ \t]*(\{\{\s*[#^\/]\s*[A-Za-z0-9_]+\s*\}\})[ \t]*(?=\n|$)/g, function(m, before, tag){ return tag; });
    var root = { kids: [] }, stack = [root], at = 0, m;
    TAG.lastIndex = 0;
    while ((m = TAG.exec(text))) {
      var top = stack[stack.length - 1];
      if (m.index > at) top.kids.push(text.slice(at, m.index));
      at = TAG.lastIndex;
      if (m[1] === '/') {
        if (stack.length < 2 || top.name !== m[2]) throw new Error('{{/' + m[2] + '}} closes a part that isn’t open there.');
        stack.pop();
      } else {
        var node = { name: m[2], block: m[1], kids: [] };
        top.kids.push(node);
        if (m[1]) stack.push(node);
      }
    }
    if (stack.length > 1) throw new Error('{{' + stack[stack.length - 1].block + stack[stack.length - 1].name + '}} is never closed: add {{/' + stack[stack.length - 1].name + '}}.');
    if (at < text.length) root.kids.push(text.slice(at));
    return root;
  }
  function render(text, values){
    values = values || {};
    function draw(n){
      return n.kids.map(function(k){
        if (typeof k === 'string') return k;
        var v = values[k.name];
        if (!k.block) return v === undefined || v === null || v === false ? '' : String(v);
        return (k.block === '#') === !!v ? draw(k) : '';
      }).join('');
    }
    return draw(parse(text));
  }
  // Every gap used: { name: true }, and those filled in somewhere: { name: true }.
  function used(root){
    var all = {}, filled = {};
    (function walk(n){ n.kids.forEach(function(k){ if (typeof k === 'string') return; all[k.name] = true; if (!k.block) filled[k.name] = true; walk(k); }); })(root);
    return { all: all, filled: filled };
  }
  // What's wrong with a prompt's text, in words, or '': what would stop Jude working, not whether it's any good.
  function issue(key, text){
    var p = of(key), t = String(text || '').trim();
    if (!p) return '';
    if (!t) return 'A prompt can’t be empty.';
    if (t.length > MAX) return 'A prompt can be at most ' + MAX.toLocaleString('en-GB') + ' characters.';
    if (p.plain) return '';
    var u;
    try { u = used(parse(t)); } catch (err) { return err.message; }
    var odd = Object.keys(u.all).filter(function(n){ return !Object.prototype.hasOwnProperty.call(p.gaps, n); })[0];
    if (odd) return 'BOLD.OS doesn’t know {{' + odd + '}}, so it would stay empty.';
    var gone = p.needs.filter(function(n){ return !u.filled[n]; })[0];
    return gone ? 'It needs {{' + gone + '}} somewhere: ' + p.gaps[gone] : '';
  }

  return { LIST: LIST, MAX: MAX, of: of, render: render, issue: issue };
});
