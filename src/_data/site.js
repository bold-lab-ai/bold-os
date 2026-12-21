import lists from '../../functions/collections.js';
import osReport from '../../functions/os-report.js';

// Site-wide constants. The one place the Firebase config, SDK version, repo URL
// and navigation are defined — layouts and partials read these, pages never repeat them.
// A local test copy (scripts/test-site.sh, BOLD_TEST=1): a demo project that only exists in the
// Firebase emulators, so nothing can reach the real one; never set for the real build.
const TEST = process.env.BOLD_TEST === '1';
// A pull request's preview (docs/PREVIEWS.md): BOLD_PREVIEW is { pr, db, functions }, as JSON; never set for the real build.
const PREVIEW = process.env.BOLD_PREVIEW ? JSON.parse(process.env.BOLD_PREVIEW) : null;

// The lists in the sidebar: each entry that is one takes its page and area from functions/collections.js and starts with
// All <title>; one with no entry yet gets its own, after the one it names.
function withLists(nav) {
  const out = nav.slice();
  for (const d of lists.all.filter((l) => l.menu !== 'none' && !nav.some((g) => g.list === l.key))) {
    const at = out.findIndex((g) => g.label === (d.after || 'How to'));
    out.splice(at < 0 ? out.length : at + 1, 0, { label: d.title, links: [], list: d.key });
  }
  return out.map((g) => {
    const d = g.list && lists.get(g.list);
    if (!d) return g;
    const all = { label: 'All ' + d.plural, href: d.page, area: d.area };
    return { ...g, href: d.page, area: d.area, list: d.menu === 'items' ? g.list : undefined, links: d.menu === 'items' ? [all] : [] };
  });
}

export default {
  testMode: TEST,
  preview: PREVIEW,
  repoUrl: 'https://github.com/bold-lab-ai/bold-os',

  // Firebase compat build from gstatic (docs/AGENTS.md-approved CDN exception,
  // 2026-09-11 — see docs/FIREBASE.md). Bump the pinned version deliberately.
  // Bumping it also means refreshing the self-hosted sign-in helper in the
  // bold-lab-ai.github.io repo, updating the pin in pages.yml and re-testing sign-in (docs/OS-DOMAIN.md).
  firebaseSdkVersion: '10.14.1',
  // BOLD's Slack workspace (not a secret: it's in every Slack web address). Named on sign-in so
  // Slack signs returning people straight in, without its consent screen (bold.js BOLD.signIn).
  slackTeam: 'T0B7DUVFEM8',
  // BOLD OS's own project, whose board change-request.js adds to.
  osBoard: osReport.BOARD,
  // Desktop notifications' Web Push key: set on the site (Settings › Notifications, settings/webPush);
  // this one only if that's empty (e.g. the local test copy).
  webPushKey: '',
  firebase: TEST ? { apiKey: 'demo-key', authDomain: 'localhost', projectId: 'demo-bold-os', storageBucket: 'demo-bold-os.appspot.com', appId: 'demo' } : {
    apiKey: 'AIzaSyDNKEMYuV0gehbKoM2acafzVbBQL489yDY',
    authDomain: 'bold-lab-ai.github.io',
    projectId: 'bold-d7ff2',
    storageBucket: 'bold-d7ff2.firebasestorage.app',
    messagingSenderId: '555050367135',
    appId: '1:555050367135:web:d90f8d7bb93a755e9fcaaa',
    measurementId: 'G-527H8R28KB',
  },

  // The lab's birthday, MM-DD (eggs.js: a confetti rule under the masthead that day). Empty: none.
  founded: '',

  fonts:
    'https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400;0,500;0,600;0,700;0,800;1,400;1,700' +
    '&family=Cabin:ital,wght@0,400;0,500;0,600;0,700;1,400&display=swap',

  // Sidebar. `href` is the page a label opens; `links` are its sub-pages. The label of a group with
  // sub-pages only opens and closes the group (bold.js, 2026-12-11), so its own page is one of them.
  // separatorAfter: a hairline under the group. `area`: its page in the BOLDiquette's
  // Who can see what (functions/access.js); shown only to whoever may view it.
  nav: withLists([
    // No sub-pages: its sections are tabs on its page.
    { label: 'BOLDiquette', href: 'boldiquette.html', links: [], area: 'boldiquette' },
    // Reddit-like threads (conversations.html, 2026-11-04; was an experiment).
    { label: 'Conversations', href: 'conversations.html', links: [], separatorAfter: true, area: 'conversations' },
    // What's on: a section of their own (2026-12-11).
    { label: 'Calendar', href: 'calendar.html', links: [], area: 'calendar' },
    // A list (functions/collections.js): its area, its page and its All link come from there, its items from bold.js.
    { label: 'Events', href: 'events.html', links: [], list: 'events', separatorAfter: true },
    // Research: the projects and their papers' internal review. Shown with Projects (the
    // lower of the two; areaWhat titles: everyone signed in sees the projects' titles, and
    // below Projects' View and Edit asks to join one, 2026-11-02); Internal review has its own area.
    { label: 'Research', href: 'projects.html', area: 'projects', areaWhat: 'titles', links: [
      { label: 'Problem Bank', href: 'problems.html', area: 'problem-bank' },
      { label: 'Projects', href: 'projects.html', area: 'projects', areaWhat: 'titles' },
      // Northstars, moonshots and stepping stones, and how they connect (#248).
      { label: 'Internal review', href: 'audit-board.html', area: 'ml-cycle' },
      // Who the lab works with (under People until 2026-12-18).
      { label: 'Partnerships', href: 'partnerships.html', area: 'partnerships' },
    ] },
    // What the lab computes on: its clusters, a list. Their servers (gpu-servers.html) are reached from them.
    { label: 'Compute', links: [], list: 'clusters', separatorAfter: true },
    { label: 'People', href: 'people.html', area: 'people', links: [
      { label: 'Members', href: 'people.html' },
      { label: 'Network', href: 'network.html' },
      { label: 'Requests', href: 'join-requests.html', area: 'requests' },
      // Who's responsible for each page, and reviews its changes.
      { label: 'Page owners', href: 'owners.html' },
    ] },
    // Jude, BOLD's own AI (under Agents until 2026-12-18).
    { label: 'Jude', href: 'jude.html', area: 'conversations', links: [
      // Talking to it, and the past ones (private conversations).
      { label: 'Chat', href: 'jude.html', area: 'conversations' },
      // What it's told (functions/prompt-list.js): each prompt is a skill, on a page of its own.
      { label: 'Prompts', href: 'prompts.html', area: 'skills' },
      { label: 'Experiments', href: 'jude-experiments.html', area: 'agents' },
      // What it runs on, and how to use it from your own tools (BOLD LLM until 2026-12-18; a guide until 2026-12-11: guide.html?guide=bold-llm comes here).
      { label: 'API', href: 'bold-llm.html', area: 'agents' },
    ] },
    // Each agent's token and what it did are on its page (agent.html, from People › Personal agents); Activity is every agent's calls together.
    { label: 'Agents', href: 'tools.html', area: 'agents', links: [
      // The MCP server: how to connect, and its tools (tools.html; tokens are made on the profile).
      { label: 'MCP server', href: 'tools.html', area: 'tools' },
      { label: 'Activity', href: 'agents.html', area: 'agents' },
      { label: 'Skills', href: 'skills.html', area: 'skills' },
    ], separatorAfter: true },
    // The other lists go after the entry they name (`after`; How to, without one) by themselves.
    { label: 'How to', links: [], list: 'guides' },
    // Its sub-pages are its cards (Firestore), filled in by bold.js after Get started, which stays
    // here for its own area (the sidebar shows it to whoever may read it, even without the Service desk).
    { label: 'Service desk', href: 'service-desk.html', area: 'service-desk', desk: true, links: [
      { label: 'Overview', href: 'service-desk.html', area: 'service-desk' },
      { label: 'Get started at BOLD', href: 'get-started.html', area: 'get-started' },
      // Asking for a coding agent subscription (under Compute until 2026-12-12).
      { label: 'Coding agents', href: 'coding-agents.html', area: 'service-desk' },
    ], separatorAfter: true },
    // The apps the lab uses (apps/{id}, Settings › Apps), the Open Intelligence Arenas first; filled in by bold.js. No page of its own.
    { label: 'Apps', links: [], apps: true, area: 'service-desk' },
    // What the lab is trying out, on its own site (signs in through Keycloak), in a new tab as the apps. Not experimental.html, below.
    { label: 'Experimental', href: 'https://dev.bold-lab.ai/', external: true, links: [], area: 'service-desk' },
    // Hidden from the sidebar for now (2026-11-05: Conversations, its only experiment, has its own
    // place); experimental.html still works. To bring it back, uncomment it and put
    // separatorAfter: true back on the Service desk.
    // Experimental features (experimental.html, 2026-11-04): code ones (src/_data/experiments.js) and
    // ones anyone who may edit the page adds on the site (experiments/{id}, filled in by bold.js).
    // The code ones (src/_data/experiments.js) are written in by the sidebar partial, from that data (not
    // imported here: the dev server would keep an old copy); the ones added on the site follow.
    // { label: 'Experimental', href: 'experimental.html', links: [], experiments: true, area: 'experimental' },
  ]),
};
