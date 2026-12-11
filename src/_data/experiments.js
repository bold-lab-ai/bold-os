// Experiments that are code (2026-11-04): a page in this repo, with its own script and styles,
// added by a change to the code (a pull request), not on the site. Each is listed on Experimental
// and in the sidebar with the ones added on the site (experiments/{id}, pages/experimental.js),
// and has its page at `href` (src/pages/experiment-<slug>.html, area "experimental").
// Read by site.js (the sidebar) and src/pages/experiments-json.njk (experiments.json, for the list).
// (Conversations was the first, 2026-11-04, until it moved above the Calendar.)
export default [
  { title: 'Sofya’s trial', summary: 'What Sofya would have said, unasked. For PIs and admins.', href: 'experiment-sofya.html' },
];
