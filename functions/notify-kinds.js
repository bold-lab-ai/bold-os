'use strict';

// What people choose to hear about (Profile › Settings; 2026-11-06, two places and new defaults 2026-12-10): each
// kind is a set of the features notifications carry (`feature` on notifications/{id}; the keys senders pass: PILOTS
// and LIVE_FEATURES in index.js, finer `kind`s beside them, notify.js's kinds). Each is on or off in two places:
// `os` (the Inbox, its count, and their computers) and `slack`. A section with `act` holds what someone has to act
// on: on in both unless they untick it; every other kind is off until they tick it, but one they asked for elsewhere (`on`: following a project). Whatever they choose, what's
// waiting on them stays in To do (myRequests), bar projects to approve: only notified. A feature in no kind always reaches its person (bar Slack: Nothing).
// `was`: the kind's id before 2026-12-10, when it was split from another (notifyPrefs `off`).
// Also read by the page (src/_data/notifyKinds.js), so the two agree.
const KINDS = [
  { section: 'Needs you', act: true, items: [
    { id: 'ask-project', label: 'Invitations to projects, and asks to join mine', features: ['project-invites'], was: 'proj-invites' },
    { id: 'asks', label: 'Asks for letters, introductions, supervision meetings and reviews', features: ['letters', 'introductions', 'supervision-requests', 'review-asked'] },
    { id: 'ask-join', label: 'Requests to join BOLD from people I invited', features: ['join-requests', 'inviter-confirm'], was: 'asks' },
    { id: 'conv-invites', label: 'Invitations to conversations', features: ['conversation-invites'] },
    { id: 'tags', label: 'Someone tagging me', features: ['tags'] },
    { id: 'card-assigned', label: 'Being put on a board card', features: ['card-assigned'], was: 'cards' },
    { id: 'review-do', label: 'Internal Review: a paper to review, changes to make, reviews out', features: ['irb-to-do', 'irb-author-cap', 'irb-reviews-out'], was: 'review' },
    { id: 'page-question', label: 'Questions about a page I own', features: ['page-question'] },
    { id: 'page-owner', label: 'Being made the owner of a page, or someone claiming one of mine', features: ['page-owner'] },
    { id: 'rota', label: 'Rota slots offered to me, asked to swap, or that an organiser puts me on or takes me off', features: ['rota-offers', 'rota-swaps', 'rota-assigned'] },
    { id: 'rota-turn', label: 'My turn to present on a rota: my date, my paper to add, and the answer when I ask to present', features: ['rota-published', 'rota-turn'] },
    { id: 'rota-organise', label: 'Rotas I organise: a presenter declining, someone asking to present, a paper or presenter missing', features: ['rota-organisers'] },
    { id: 'setup', label: 'My projects and problems missing something', features: ['project-setup', 'problem-verifier'], was: 'proj-people-mine' },
    { id: 'organise', label: 'Event series I organise: one to release, or an edition due', features: ['series-added', 'series-due'], was: 'events' },
    { id: 'probation', label: 'Someone objecting to what I added to a list', features: ['probation-objected'] },
    { id: 'first-week', label: 'My first week in a new group', features: ['group-trial'], was: 'group' },
  ] },
  { section: 'Needs you, as a PI or admin', act: true, pi: true, items: [
    { id: 'pi-requests', label: 'Requests to change group, and to let an agent act', features: ['group-requests', 'agent-requests'] },
    { id: 'pi-proposals', label: 'Proposed changes and projects to decide', features: ['proposals', 'project-proposals'] },
    { id: 'pi-lists', label: 'What’s new on the lists, while I can object to it', features: ['list-added'] },
    { id: 'pi-venues', label: 'Venues proposed for Internal Review', features: ['venue-proposed'] },
    { id: 'pi-link', label: 'The Slack invite link expiring', features: ['invite-link-reminder'] },
    { id: 'pi-baselines', label: 'AutoAstra baselines waiting for compute', features: ['baseline-requests'] },
  ] },
  { section: 'What I asked for', items: [
    { id: 'answers', label: 'Answers to my requests', features: ['ask-answered', 'project-decided'], was: 'asks' },
    { id: 'proposal-decided', label: 'Proposed changes accepted or declined, and commits to mine', features: ['proposal-decided', 'proposal-commit'] },
    { id: 'probation-kept', label: 'What I added to a list, kept', features: ['probation-kept'] },
  ] },
  { section: 'Conversations and comments', items: [
    { id: 'conv-mine', label: 'Replies to my messages', features: ['conversation-reply-mine'] },
    { id: 'conv-in', label: 'Other replies in conversations I’m in', features: ['conversation-replies', 'conversation-moved'] },
    { id: 'conv-new', label: 'New conversations', features: ['conversation-new'], osOnly: true },
    { id: 'card-comments', label: 'Comments on cards I’m on or raised', features: ['card-comments'] },
    { id: 'page-comments', label: 'Comments on pages I wrote or replied on', features: ['guide-comments', 'part-comment'] },
  ] },
  { section: 'Projects, boards and pages', items: [
    { id: 'proj-people-mine', label: 'People joining or leaving my projects', features: ['project-joined-mine', 'project-left-mine'] },
    { id: 'proj-followed', label: 'New conversations in projects I follow', features: ['project-followed'], osOnly: true, on: true },
    { id: 'cards', label: 'Cards I’m on or raised: moved, done', features: ['card-moved', 'card-done'] },
    { id: 'review', label: 'Internal Review: my papers’ progress and comments', features: ['irb-board'] },
    { id: 'page-proposals', label: 'Proposed changes to what I wrote or made', features: ['part-proposal', 'skill-proposal', 'tool-proposal'] },
  ] },
  { section: 'Events and groups', items: [
    { id: 'events', label: 'Event series I joined: new, moved or cancelled editions', features: ['edition-new', 'edition-moved', 'edition-cancelled'] },
    { id: 'group', label: 'My group: changes, and being ready for the next', features: ['group-changed', 'group-ready'] },
  ] },
  { section: 'As a PI or admin', pi: true, items: [
    { id: 'pi-eligible', label: 'Who meets the next group’s requirements', features: ['group-eligible'], was: 'pi-requests' },
    { id: 'pi-concerns', label: 'The reviewer’s concerns about a proposed change', features: ['proposal-reviewer'], was: 'pi-proposals' },
    { id: 'pi-calls', label: 'New calls for papers', features: ['venue-calls'], was: 'pi-venues' },
  ] },
];
const BY_ID = {}, BY_FEATURE = {};
KINDS.forEach((s) => s.items.forEach((i) => { BY_ID[i.id] = { act: !!(s.act || i.on), was: i.was || i.id }; i.features.forEach((f) => { BY_FEATURE[f] = i.id; }); }));
const IDS = Object.keys(BY_ID);
// Pure: the kind a feature is in, or ''.
const kindOf = (feature) => BY_FEATURE[String(feature || '')] || '';
// Pure: whether a kind is on in `where` ('os' | 'slack') for someone with these notifyPrefs. (The page does the same: profile-notify.js.)
function isOn(prefs, id, where){
  const k = BY_ID[id], p = prefs || {}, mine = ((p.on || {})[where] || {})[id];
  if (!k) return true;
  if (typeof mine === 'boolean') return mine;
  if (where === 'slack' && (p.off || []).indexOf(k.was) >= 0) return false;
  return k.act;
}
// Pure: whether they hear of `feature` in `where`.
const wants = (prefs, feature, where) => { const id = kindOf(feature); return !id || isOn(prefs, id, where); };

module.exports = { KINDS, IDS, kindOf, isOn, wants };
