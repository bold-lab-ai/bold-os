// Static build for BOLD OS. Templates, layouts and data live in src/; the site is
// written to _site/ with the same flat URLs the site has always had
// (events.html, audit-board.html, …) — Slack messages and bookmarks deep-link to them.
import fs from 'node:fs';
import path from 'node:path';

export default function (eleventyConfig) {
  // Static files served as-is.
  eleventyConfig.addPassthroughCopy({ 'src/assets': 'assets' });
  eleventyConfig.addPassthroughCopy({ 'functions/guide-anchors.js': 'assets/js/guide-anchors.js' });
  eleventyConfig.addPassthroughCopy({ 'functions/project-commitment.js': 'assets/js/project-commitment.js' });
  // The three-way merge proposals use: one file for the server and the pages (#177).
  eleventyConfig.addPassthroughCopy({ 'functions/merge.js': 'assets/js/merge.js' });
  // The lists (Events, How to…): the server's, the pages' and the build's (src/_data/lists.js).
  eleventyConfig.addPassthroughCopy({ 'functions/collections.js': 'assets/js/collections.js' });
  // The rotas (the group meetings, the reading group): the server's, the pages' and the build's (src/_data/rotas.js).
  eleventyConfig.addPassthroughCopy({ 'functions/rota-kinds.js': 'assets/js/rota-kinds.js' });
  // What the monitor counts (who consumes what): the server's and the pages'.
  eleventyConfig.addPassthroughCopy({ 'functions/monitor-things.js': 'assets/js/monitor-things.js' });
  eleventyConfig.addPassthroughCopy({ 'functions/gpu-model.js': 'assets/js/gpu-model.js' });
  eleventyConfig.addPassthroughCopy({ 'functions/partnerships-model.js': 'assets/js/partnerships-model.js' });
  eleventyConfig.addPassthroughCopy({ 'functions/research-map.js': 'assets/js/research-map.js' });
  // What Jude is told, prompt by prompt: the server's and Jude › Prompts'.
  eleventyConfig.addPassthroughCopy({ 'functions/prompt-list.js': 'assets/js/prompt-list.js' });
  // Who owns each page: the server's and Page owners'.
  eleventyConfig.addPassthroughCopy({ 'functions/page-owners.js': 'assets/js/page-owners.js' });
  eleventyConfig.addPassthroughCopy({ 'functions/project-pitch.js': 'assets/js/project-pitch.js' });
  // A problem's category (method, benchmark, open_question): the server's and the pages'.
  eleventyConfig.addPassthroughCopy({ 'functions/problem-category.js': 'assets/js/problem-category.js' });
  // When the home letters are due, and which is current: the server's and the home page's (letter-due.js).
  eleventyConfig.addPassthroughCopy({ 'functions/letter-due.js': 'assets/js/letter-due.js' });
  // Each person's timezone (their Slack profile's): the server's reminders and the pages' meeting times (local-time.js).
  eleventyConfig.addPassthroughCopy({ 'functions/local-time.js': 'assets/js/local-time.js' });

  eleventyConfig.addPassthroughCopy({ 'functions/conversation-topics.js': 'assets/js/conversation-topics.js' });

  // The theme tool (tools/theme, at /theme/): the ground truth for the site's colours, live but
  // not in the sidebar. It reads the CSS and JS it finds uses of each colour in from this list.
  eleventyConfig.addPassthroughCopy({ 'tools/theme': 'theme' });
  const list = (dir) => fs.readdirSync(dir, { recursive: true })
    .filter((f) => /\.(css|js)$/.test(f)).map((f) => path.posix.join(dir.replace(/^src\//, ''), f.split(path.sep).join('/')));
  eleventyConfig.addTemplate('theme-files.html', JSON.stringify([...list('src/assets/css'), ...list('src/assets/js')]),
    { permalink: 'theme/files.json' });

  // Page bodies are plain HTML; only layouts and partials use Nunjucks.
  eleventyConfig.addFilter('navState', (groups, current) =>
    groups.map((g) => {
      const links = g.links.map((l) => ({ ...l, active: l.href === current }));
      // A group's label is "active" only when its own page is the current one
      // and none of its sub-links is (the Guide link and its label share an href).
      const active = !links.some((l) => l.active) && g.href === current;
      return { ...g, active, links };
    }),
  );

  eleventyConfig.addFilter('concat', (a, b) => a.concat(b));
  eleventyConfig.addFilter('uniq', (a) => [...new Set(a)]);

  // page-files.json (src/pages/page-files.njk): the site's pages (not its redirects) and the files each is made of.
  eleventyConfig.addFilter('pageFiles', (all) => JSON.stringify({ pages: all.filter((p) => p.data.layout && /(\.html|\/)$/.test(p.url || ''))
    .map(({ url, inputPath, data: d }) => ({ page: url.replace(/^\//, '') || 'index.html', title: String(d.title || '').replace(/ \| BOLD Lab$/, ''), area: d.area || '',
      files: [inputPath.replace(/^\.\//, ''), ...(d.css ? ['src/assets/css/pages/' + d.css + '.css'] : []), ...(d.scripts || []).map((s) => 'src/assets/js/' + s)] }))
    .sort((a, b) => a.title.localeCompare(b.title)) }));

  // JSON safe to inline in a <script type="application/json"> (no "</script>").
  eleventyConfig.addFilter('jsonScript', (value) => JSON.stringify(value ?? null).replace(/</g, '\\u003c'));

  return {
    dir: { input: 'src', includes: '_includes', data: '_data', output: '_site' },
    htmlTemplateEngine: false,
    markdownTemplateEngine: false,
    templateFormats: ['html', 'njk'],
  };
}
