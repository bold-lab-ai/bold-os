'use strict';

// Slack threads into Conversations (conversations.html, 2026-11-04), saved as a post
// (conversations/{id}) with the thread's replies under it (conversations/{id}/messages), by the
// people who wrote them. Two ways in, the same checks:
// - slackThread { url, topicId }: Import from Slack on the page → { id } (the post; one already brought in
//   keeps its id, so a thread is never in twice: sending it again refreshes it from Slack).
// - Take it to the BOLD OS, a message shortcut in Slack (callback_id send_to_conversations, on any
//   message of the thread): handleShortcut answers Slack at once by writing conversationImports/{id}
//   (server only); onConversationImport does the work and tells its sender, by the shortcut's
//   response_url, where to choose a topic or find the refreshed conversation.
// Only a thread its sender can read in Slack themselves: a public channel, or a private channel or
// group DM they're in; never a one-to-one DM. The bot must be in the channel (Slack's
// not_in_channel otherwise), and needs channels:history, groups:history, mpim:history and
// channels:read, groups:read, mpim:read. Who may: Conversations' Edit (bringing one in is posting).

// Pure: a Slack message link → { channel, ts, thread } (thread: its thread's ts when the link is
// to a reply), or null. https://<team>.slack.com/archives/<C…>/p<16 digits>[?thread_ts=…&cid=…]
function parseSlackLink(url){
  let u;
  try { u = new URL(String(url || '').trim()); } catch (e) { return null; }
  if (u.protocol !== 'https:' || !/(^|\.)slack\.com$/.test(u.hostname)) return null;
  const m = u.pathname.match(/^\/archives\/([A-Z0-9]+)\/p(\d{16})\/?$/);
  if (!m) return null;
  const ts = m[2].slice(0, 10) + '.' + m[2].slice(10);
  const thread = u.searchParams.get('thread_ts');
  return { channel: m[1], ts, thread: /^\d{10}\.\d{6}$/.test(thread || '') ? thread : ts };
}

// Pure: Slack's mrkdwn → plain text: <@U…> → @Name, <url|text> → text, <url> → url, <#C…|name> → #name,
// <!here> → @here, and its &amp; &lt; &gt; back.
function slackPlain(text, names){
  return String(text || '')
    .replace(/<@([A-Z0-9]+)(\|[^>]*)?>/g, (x, id) => '@' + ((names && names[id]) || 'someone'))
    .replace(/<#[A-Z0-9]+\|([^>]*)>/g, '#$1')
    .replace(/<!(here|channel|everyone)[^>]*>/g, '@$1')
    .replace(/<(https?:[^|>]+)\|([^>]+)>/g, '$2')
    .replace(/<(https?:[^>]+)>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

// Pure: a Slack message as Markdown (markdown.js renders it, keeping single line breaks): from its
// rich text (`blocks`: lists with their nesting, numbered or not, quotes, code blocks, bold, italic,
// struck, code, links, people as tags, emoji), else from its text (Slack's mrkdwn).
function slackMarkdown(m, names){
  const blocks = (m && m.blocks || []).filter((b) => b && b.type === 'rich_text');
  if (!blocks.length) return mrkdwnToMarkdown(m && m.text, names);
  const out = [];
  const name = (id) => (names && names[id]) || 'someone';
  const inline = (els) => (els || []).map((e) => {
    if (e.type === 'text') {
      let t = String(e.text || ''), st = e.style || {};
      if (st.code) return '`' + t.replace(/`/g, "'") + '`';
      // Markdown marks can't wrap spaces at their ends: put those outside.
      const lead = t.match(/^\s*/)[0], trail = t.slice(lead.length).match(/\s*$/)[0], core = t.slice(lead.length, t.length - trail.length);
      if (!core) return t;
      let c = core;
      if (st.strike) c = '~~' + c + '~~';
      if (st.italic) c = '*' + c + '*';
      if (st.bold) c = '**' + c + '**';
      return lead + c + trail;
    }
    if (e.type === 'link') return e.text && e.text !== e.url ? '[' + e.text + '](' + e.url + ')' : String(e.url || '');
    if (e.type === 'user') return '@[' + name(e.user_id) + '](' + e.user_id + ')';
    if (e.type === 'usergroup') return '@group';
    if (e.type === 'channel') return '#channel';
    if (e.type === 'broadcast') return '@' + (e.range || 'here');
    if (e.type === 'emoji') return e.unicode ? String.fromCodePoint(...String(e.unicode).split('-').map((h) => parseInt(h, 16))) : ':' + e.name + ':';
    if (e.type === 'date') return e.fallback || '';
    return e.text || '';
  }).join('');
  // Blocks are a blank line apart, except a list straight after a list (its nested part).
  let lastList = false;
  const push = (text, isList) => {
    if (isList && lastList) out[out.length - 1] += '\n' + text; else out.push(text);
    lastList = isList;
  };
  for (const b of blocks) for (const el of (b.elements || [])) {
    if (el.type === 'rich_text_section') push(inline(el.elements).replace(/\n+$/, ''), false);
    else if (el.type === 'rich_text_list') {
      const pad = '  '.repeat(el.indent || 0), ordered = el.style === 'ordered';
      push((el.elements || []).map((it, i) => pad + (ordered ? ((el.offset || 0) + i + 1) + '. ' : '- ') + inline(it.elements).replace(/\n/g, ' ')).join('\n'), true);
    }
    else if (el.type === 'rich_text_preformatted') push('```\n' + (el.elements || []).map((e) => e.text || e.url || '').join('').replace(/\n+$/, '') + '\n```', false);
    else if (el.type === 'rich_text_quote') push(inline(el.elements).replace(/\n+$/, '').split('\n').map((l) => '> ' + l).join('\n'), false);
  }
  return out.filter((x) => x.trim()).join('\n\n');
}
// Pure: Slack's mrkdwn → Markdown, for a message without rich text (from an app, say).
function mrkdwnToMarkdown(text, names){
  return String(text || '')
    .replace(/<@([A-Z0-9]+)(\|[^>]*)?>/g, (x, id) => '@[' + ((names && names[id]) || 'someone') + '](' + id + ')')
    .replace(/<#[A-Z0-9]+\|([^>]*)>/g, '#$1')
    .replace(/<!(here|channel|everyone)[^>]*>/g, '@$1')
    .replace(/<(https?:[^|>]+)\|([^>]+)>/g, '[$2]($1)')
    .replace(/<(https?:[^>]+)>/g, '$1')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1**$2**')
    .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, '$1*$2*')
    .replace(/(^|[\s(])~([^~\n]+)~(?=[\s).,!?:;]|$)/g, '$1~~$2~~')
    .replace(/^(\s*)[•◦▪]\s+/gm, '$1- ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

// Pure: may this person read the channel? info: conversations.info's channel; isMember: whether they're in it.
// Pure: a private channel or a group DM (not a direct message: those are never brought in).
function isPrivate(ch){ return !!(ch && (ch.is_private || ch.is_mpim || ch.is_group)); }
function mayRead(info, isMember){
  if (!info || info.is_im) return false;
  if (info.is_private || info.is_mpim || info.is_group) return !!isMember;
  return true;   // a public channel: anyone in the BOLD Slack
}

// Pure: conversations.replies' messages → the thread, the first being its post. names: { slackId: name }.
function threadOf(messages, names){
  const who = (m) => (names && names[m.user]) || (m.user_profile && (m.user_profile.real_name || m.user_profile.name)) || m.username || 'someone';
  const at = (m) => Math.round(parseFloat(m.ts) * 1000);
  const keep = (messages || []).filter((m) => m && m.ts && (!m.subtype || m.subtype === 'thread_broadcast'));
  if (!keep.length) return null;
  const [first, ...rest] = keep;
  return {
    post: { who: who(first), text: slackMarkdown(first, names), title: slackPlain(first.text, names), at: at(first) },
    replies: rest.map((m) => ({ who: who(m), text: slackMarkdown(m, names), at: at(m) })).filter((r) => r.text.trim()),
  };
}

// Pure: a Slack thread's post id, the same whichever way it came in.
const postIdOf = (channel, thread) => 'slack-' + channel + '-' + String(thread).replace('.', '');

// Pure: the card a moved thread gets, in Slack (an attachment with a coloured edge, Block Kit inside),
// like an app's notification rather than a bot's line. kind 'moved': in the thread, for everyone in it;
// 'nudge': to someone who replied there afterwards, only them. o: { title, url, byId, byName, replies,
// channelName, private } → { text (the fallback, for notifications), attachments }.
const CARD_COLOR = '#1f3a5f';
function movedCard(kind, o){
  o = o || {};
  const clean = (t) => String(t || '').replace(/[<>|]/g, '');
  const title = clean(o.title).slice(0, 280);
  const who = o.byId ? '<@' + o.byId + '>' : clean(o.byName) || 'Someone';
  const nudge = kind === 'nudge';
  const head = nudge ? 'This thread lives on BOLD.OS now' : 'Thread moved to BOLD.OS';
  const fields = [{ type: 'mrkdwn', text: '*MOVED BY*\n' + who }];
  if (o.replies != null) fields.push({ type: 'mrkdwn', text: '*REPLIES*\n' + Number(o.replies || 0) });
  if (o.private) fields.push({ type: 'mrkdwn', text: '*WHO SEES IT*\n' + (o.channelName ? clean(o.channelName) + '’s members' : 'This channel’s members') });
  const blocks = [
    { type: 'section', text: { type: 'mrkdwn', text: '*' + head + '*' + (title ? '\n“' + title + '”' : '') } },
    { type: 'section', fields },
    { type: 'actions', elements: [{ type: 'button', style: 'primary', text: { type: 'plain_text', text: nudge ? 'Reply on BOLD.OS' : 'Open on BOLD.OS' }, url: o.url, action_id: 'open_conversation' }] },
    { type: 'context', elements: [{ type: 'mrkdwn', text: nudge
      ? 'Only you can see this. Your reply stays here, but it isn’t copied to BOLD.OS.'
      : 'The thread stays writable. Anyone who replies here gets a private note pointing to BOLD.OS.' }] },
  ];
  return { text: head + (title ? ': “' + title + '”' : ''), attachments: [{ color: CARD_COLOR, blocks }] };
}

// Pure: whether Slack message event `e` is someone's reply in a thread (not its first message, not
// a bot's, not an edit, a join or anything else with a subtype) → its thread's ts, or ''.
function threadReplyOf(e){
  if (!e || e.type !== 'message' || e.subtype || e.bot_id || !e.user) return '';
  if (!e.thread_ts || e.thread_ts === e.ts) return '';
  return String(e.thread_ts);
}

module.exports = function({ db, onCall, onDocumentCreated, onDocumentUpdated, HttpsError, logger, SLACK_BOT_TOKEN, signedInEmail, access, slackIdForEmail, FieldValue, SITE_URL, postInChannel, slackText, nudgeInThread, noteFor, dmByEmail, emailForSlackId, rolesEmails }){
  const { withTopic } = require('./conversation-topic-writes');
  const PAGE = SITE_URL + 'conversations.html';
  // A thread newly in Conversations says so in the thread, for everyone in it (pilot conversation-sent;
  // until it's live its testers get it instead). Not when one is refreshed. Never fails the send.
  async function announce(token, link, channelName, r, who, whoId){
    if (r.existed || !postInChannel) return;
    const url = PAGE + '#post=' + encodeURIComponent(r.id);
    const card = movedCard('moved', { title: r.title, url, byId: whoId, byName: who, replies: r.replies, channelName: r.channelName ? '#' + r.channelName : '', private: r.private });
    await postInChannel(token, 'conversation-sent', link.channel, channelName || link.channel, Object.assign({ thread_ts: link.thread, unfurl_links: false }, card))
      .catch((e) => logger.warn('Announcing a thread in Conversations failed', { error: String(e && e.message || e) }));
  }
  async function api(token, method, params){
    const res = await fetch('https://slack.com/api/' + method + '?' + new URLSearchParams(params), { headers: { 'Authorization': 'Bearer ' + token } });
    const json = await res.json();
    if (!json.ok) logger.warn('Slack API call failed', { method, error: json.error, needed: json.needed });
    return json;
  }
  const refuse = (json, what) => {
    const e = json && json.error;
    if (e === 'not_in_channel' || e === 'channel_not_found') throw new HttpsError('failed-precondition', 'BOLD.OS’s Slack app isn’t in that channel: add it there (/invite @BOLD OS), then try again.');
    if (e === 'missing_scope') throw new HttpsError('failed-precondition', 'BOLD.OS’s Slack app can’t read ' + what + ' yet (it needs ' + (json.needed || 'more permissions') + '): ask an admin.');
    if (e === 'thread_not_found' || e === 'message_not_found') throw new HttpsError('not-found', 'No such thread.');
    throw new HttpsError('unavailable', 'Slack said no (' + (e || 'no answer') + ').');
  };

  // The thread `link` points to, if `slackId` (its sender) can read it → { t, ch }.
  async function readThread(token, link, slackId){
    const info = await api(token, 'conversations.info', { channel: link.channel });
    if (!info.ok) refuse(info, 'channels');
    const ch = info.channel || {};
    if (ch.is_im) throw new HttpsError('permission-denied', 'Direct messages can’t be brought in.');
    // A private channel's or group DM's members: who may bring it in, and who reads it on BOLD.OS (readers).
    const members = isPrivate(ch) ? await membersOf(token, link.channel) : null;
    const member = !!(members && slackId && members.indexOf(slackId) >= 0);
    if (!mayRead(ch, member)) throw new HttpsError('permission-denied', 'Only a thread you can read in Slack: you aren’t in that channel.');
    const messages = [];
    let cursor = '';
    do {
      const r = await api(token, 'conversations.replies', Object.assign({ channel: link.channel, ts: link.thread, limit: '200' }, cursor ? { cursor } : {}));
      if (!r.ok) refuse(r, 'messages');
      messages.push(...(r.messages || []));
      cursor = (r.response_metadata && r.response_metadata.next_cursor) || '';
    } while (cursor && messages.length < 1000);
    // Names from the roster (people, synced from Slack), for the authors and the @mentions.
    const ids = new Set();
    messages.forEach((m) => { if (m.user) ids.add(m.user); String(m.text || '').replace(/<@([A-Z0-9]+)/g, (x, id) => ids.add(id)); });
    const names = {}, idList = Array.from(ids);
    for (let i = 0; i < idList.length; i += 30) {
      (await db.collection('people').where('slackId', 'in', idList.slice(i, i + 30)).get()).docs.forEach((d) => { names[d.data().slackId] = d.data().name; });
    }
    const t = threadOf(messages, names);
    if (!t) throw new HttpsError('not-found', 'That thread is empty.');
    return { t, ch, messages, members };
  }
  // Every member of channel `channel` (Slack user ids).
  async function membersOf(token, channel){
    const out = [];
    let cursor = '';
    do {
      const r = await api(token, 'conversations.members', Object.assign({ channel, limit: '1000' }, cursor ? { cursor } : {}));
      if (!r.ok) refuse(r, 'who is in a channel');
      out.push(...(r.members || []));
      cursor = (r.response_metadata && r.response_metadata.next_cursor) || '';
    } while (cursor);
    return out;
  }
  // Someone joined or left a private channel (Slack's member_joined_channel / member_left_channel):
  // the conversations brought in from it follow its members (readers; slackReaders, the channel's members, kept
  // for the warning when someone widens who reads it), unless someone set who reads it by hand (accessBy).
  // → how many were updated.
  async function syncReaders(token, channel){
    const posts = (await db.collection('conversations').where('slack.channel', '==', String(channel || '')).get()).docs
      .filter((d) => d.data().private === true || (d.data().slackReaders || []).length);
    if (!posts.length) return 0;
    const readers = await membersOf(token, channel);
    const batch = db.batch();
    posts.forEach((d) => batch.update(d.ref, d.data().accessBy || d.data().private !== true ? { slackReaders: readers } : { readers, slackReaders: readers }));
    await batch.commit();
    return posts.length;
  }

  // Saves the thread as a post → { id, title, existed }. Sent again, it's refreshed: its text and its Slack
  // replies as they are now (new ones added), its votes and the replies written on BOLD.OS kept.
  // about: { project, projectTitle } when brought in from a project's Conversations tab (a new, open thread only).
  async function saveThread(token, link, team, sender, about, topicId, draftTopic){
    const id = postIdOf(link.channel, link.thread), ref = db.collection('conversations').doc(id);
    const had = await ref.get();
    const { t, ch, members } = await readThread(token, link, sender.slackId);
    // Its Slack channel's visibility, inherited: a private channel's or group DM's conversation is read only by
    // that channel's members (readers: Slack user ids, as the sign-in carries; firestore.rules), PIs and admins
    // included only if they're in it. A public channel's, by everyone who sees Conversations.
    const vis = { private: !!members, readers: members || [] };
    const first = (t.post.title.split('\n').map((l) => l.replace(/^[\s•◦▪-]+/, '').trim()).filter(Boolean)[0] || 'From Slack');
    const title = first.length > 120 ? first.slice(0, 117).replace(/\s+\S*$/, '') + '…' : first;
    const slack = { channel: link.channel, channelName: ch.name ? '#' + ch.name : '', thread: link.thread,
      permalink: (team || 'https://slack.com') + '/archives/' + link.channel + '/p' + link.thread.replace('.', '') };
    const slackLastAt = t.replies.reduce((latest, r) => Math.max(latest, r.at), t.post.at);
    const reply = (r) => ({ parent: id, body: r.text, name: r.who, createdBy: '', at: r.at, source: 'slack' });
    if (had.exists) {
      const batch = db.batch();
      const old = had.data(), mine = (await ref.collection('messages').where('source', '==', 'slack').get()).size;
      // Who reads it follows the channel again, unless someone set it by hand (accessBy: Who can read it › Change).
      batch.set(ref, Object.assign({ title, body: t.post.text, slack, slackLastAt, slackReaders: vis.readers, slackReplies: t.replies.length,
        replies: Math.max(0, (old.replies || 0) - (old.slackReplies != null ? old.slackReplies : mine)) + t.replies.length, refreshedAt: FieldValue.serverTimestamp() },
        old.accessBy ? {} : { private: vis.private, readers: vis.readers }), { merge: true });
      // Each Slack reply keeps its id (its place in the thread), so its votes stay.
      t.replies.forEach((r, i) => batch.set(ref.collection('messages').doc('slack-' + i), reply(r), { merge: true }));
      await batch.commit();
      return { id, title, existed: true };
    }
    try {
      await withTopic(db, topicId, draftTopic, tx => {
        tx.create(ref, Object.assign({ topicId, title, body: t.post.text, name: t.post.who, createdBy: '', at: t.post.at, source: 'slack', slack, slackLastAt, private: vis.private, readers: vis.readers, slackReaders: vis.readers, votes: {}, replies: t.replies.length, slackReplies: t.replies.length,
          broughtBy: { email: sender.email, name: sender.name || '' }, broughtAt: FieldValue.serverTimestamp() }, about && !vis.private ? about : {}));
        t.replies.forEach((r, i) => tx.set(ref.collection('messages').doc('slack-' + i), Object.assign(reply(r), { votes: {} })));
      });
    } catch (e) { const again = await ref.get(); if (again.exists) return { id, title: again.data().title, existed: true }; throw e; }
    return { id, title, existed: false, channelName: ch.name || '', replies: t.replies.length, private: vis.private };
  }
  async function personFor(email){
    const s = await db.collection('people').where('email', '==', email).limit(1).get();
    return s.empty ? {} : s.docs[0].data();
  }

  // Starting a chat (a Slack thread brought in is one): Conversations' Edit, as replying and voting.
  const STARTS = 'You can’t post in Conversations yet (BOLDiquette › Who can do what).';
  async function startsChats(email){ return access.can(email, 'conversations', 'edit'); }

  const slackThread = onCall({ secrets: [SLACK_BOT_TOKEN] }, async (request) => {
    const email = signedInEmail(request).toLowerCase();
    await access.requireAccess(email, 'conversations', 'edit');
    if (!(await startsChats(email))) throw new HttpsError('permission-denied', STARTS);
    const link = parseSlackLink((request.data || {}).url);
    if (!link) throw new HttpsError('invalid-argument', 'That isn’t a link to a Slack message: in Slack, a message’s ⋯ menu → Copy link.');
    // From a project's Conversations tab: about that project, if they see it (its people, or Projects' View).
    let about = null;
    if (request.data.project) {
      const pid = String(request.data.project);
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(pid)) throw new HttpsError('invalid-argument', 'Which project?');
      const ws = await db.collection('projectWorkspaces').doc(pid).get();
      const sees = ws.exists && ((ws.data().members || []).map((e) => String(e).toLowerCase()).indexOf(email) >= 0 || await access.can(email, 'projects', 'view'));
      if (!sees) throw new HttpsError('permission-denied', 'You can’t see that project.');
      about = { project: pid, projectTitle: String(ws.data().title || '').slice(0, 300) };
    }
    const topicId = request.data.topicId;
    const p = await personFor(email);
    const token = SLACK_BOT_TOKEN.value(), r = await saveThread(token, link, new URL(String(request.data.url)).origin, { email, name: p.name || '', slackId: p.slackId || await slackIdForEmail(email) }, about, topicId, request.data.newTopic);
    await announce(token, link, r.channelName, r, p.name, p.slackId || '');
    return r;
  });

  // Take it to the BOLD OS (Slack's message_action payload): written down at once, done by onConversationImport.
  async function handleShortcut(payload){
    const msg = payload.message || {}, channel = (payload.channel || {}).id || '';
    await db.collection('conversationImports').add({
      slackId: (payload.user || {}).id || '', channel, thread: msg.thread_ts || msg.ts || '', team: payload.team && payload.team.domain ? 'https://' + payload.team.domain + '.slack.com' : '',
      responseUrl: payload.response_url || '', at: Date.now(),
    });
  }
  async function tell(url, text){
    if (!url) return;
    await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ response_type: 'ephemeral', replace_original: false, text }) })
      .catch((e) => logger.warn('Answering a shortcut failed', { error: String(e) }));
  }
  const onConversationImport = onDocumentCreated({ document: 'conversationImports/{id}', secrets: [SLACK_BOT_TOKEN] }, async (event) => {
    const d = event.data && event.data.data();
    if (!d || d.doneAt) return;
    let out;
    try {
      const p = (await db.collection('people').where('slackId', '==', d.slackId).limit(1).get()).docs[0];
      const email = p ? String(p.data().email || '').toLowerCase() : '';
      if (!email) throw new HttpsError('permission-denied', 'BOLD.OS doesn’t know you yet: sign in to BOLD.OS once with Slack.');
      if (!(await startsChats(email))) throw new HttpsError('permission-denied', STARTS);
      if (!/^\d{10}\.\d{6}$/.test(d.thread) || !d.channel) throw new HttpsError('invalid-argument', 'That message can’t be sent.');
      const token = SLACK_BOT_TOKEN.value(), link = { channel: d.channel, ts: d.thread, thread: d.thread };
      const existing = await db.collection('conversations').doc(postIdOf(link.channel, link.thread)).get();
      if (existing.exists) {
        const r = await saveThread(token, link, d.team, { email, name: p.data().name || '', slackId: d.slackId });
        out = { id: r.id, text: 'Updated in Conversations: <' + PAGE + '#post=' + encodeURIComponent(r.id) + '|' + String(r.title).replace(/[<>|]/g, '') + '>' };
      } else {
        const permalink = (d.team || 'https://slack.com') + '/archives/' + link.channel + '/p' + link.thread.replace('.', '');
        out = { text: '<' + PAGE + '#import=' + encodeURIComponent(permalink) + '|Choose a topic on BOLD.OS> to import this thread.' };
      }
    } catch (e) {
      out = { error: String(e && e.message || e), text: 'Not sent to Conversations: ' + String(e && e.message || e) };
    }
    await tell(d.responseUrl, out.text);
    await event.data.ref.set({ doneAt: Date.now(), postId: out.id || '', error: out.error || '' }, { merge: true });
  });

  // Slack ids → their emails (people/{id}.slackId), those known.
  async function emailsOfSlackIds(ids){
    const out = [];
    for (let i = 0; i < ids.length; i += 30) {
      (await db.collection('people').where('slackId', 'in', ids.slice(i, i + 30)).get()).docs.forEach((p) => out.push(String(p.data().email || '').toLowerCase()));
    }
    return out.filter(Boolean);
  }
  // A reply's post keeps count of its replies (clients can't change it: firestore.rules).
  // Who's in a conversation: whoever started it (or brought it in), and whoever replied on BOLD.OS, or in the
  // comment thread it was made from (comment-conversation.js); a card's, its maker and assignees too.
  // A conversation that's an item's comments (functions/item-kinds.js): whose the item is.
  const items = require('./item-kinds')({});
  async function itemPeople(post){
    const it = items.aboutItem((post.from || {}).on);
    return it ? items.of(it.store).people((await db.collection(it.store).doc(it.id).get()).data()) : [];
  }
  // Whoever a comment on an item tags and can see it (tags tell nobody in other conversations: index.js TAG_SILENT): on
  // their Notifications page, linked to the comment. → their emails, not to be told twice.
  async function tellTagged(post, d, href){
    const it = items.aboutItem((post.from || {}).on), ids = Array.from(new Set((String(d.body || '').match(/\]\((U[A-Z0-9]+)\)/g) || []).map((t) => t.slice(2, -1))));
    if (!it || !ids.length) return [];
    const area = items.of(it.store).def.area, by = String(d.createdBy || '').toLowerCase(), to = [];
    for (const e of await emailsOfSlackIds(ids)) if (e && e !== by && await access.can(e, area, 'view')) to.push(e);
    if (to.length) await noteFor(to, { text: '🏷️ ' + (d.name || 'Someone') + ' tagged you in a comment on “' + String(post.title || '').replace(/[<>|]/g, '') + '”.', href, feature: 'tags', source: 'conversations', about: 'conversation:' + (post.id || it.post) });
    return to;
  }
  // A message of an item's comments, on the item's page (conversations-forum.js opts.thread); else in Conversations.
  const messageUrl = (pid, post, mid) => (post.from || {}).kind === 'item' && post.from.url ? post.from.url + '#msg=' + encodeURIComponent(mid) : PAGE + '#post=' + encodeURIComponent(pid) + '&msg=' + encodeURIComponent(mid);
  async function peopleIn(pid, post){
    const out = new Set([String(post.createdBy || (post.broughtBy || {}).email || '').toLowerCase()]);
    // A card's conversation: whoever made the card and whoever's on it, as its comments were told.
    // An Internal Review card's: its author and both reviewers, as its Discussion was told.
    const review = /^review\/([^/]+)\/([^/]+)$/.exec(String((post.from || {}).on || ''));
    if (review) {
      const r = (await db.collection('boards').doc(review[1]).collection('cards').doc(review[2]).get()).data() || {};
      [(r.submittedBy || {}).email, (r.reviewers || {}).junior, (r.reviewers || {}).senior].forEach((e) => out.add(String(e || '').toLowerCase()));
    }
    const card = /^card\/([^/]+)\/([^/]+)$/.exec(String((post.from || {}).on || ''));
    if (card) {
      const c = (await db.collection('projectWorkspaces').doc(card[1]).collection('work').doc(card[2]).get()).data() || {};
      [(c.by || {}).email].concat(c.assigneeEmails || []).forEach((e) => out.add(String(e || '').toLowerCase()));
    }
    for (const e of await itemPeople(post)) out.add(e);
    (await db.collection('conversations').doc(pid).collection('messages').where('source', 'in', ['site', 'comment']).get()).docs
      .forEach((m) => out.add(String(m.data().createdBy || '').toLowerCase()));
    // And whoever was invited to it (Invite; onConversationInvite).
    const invited = [];
    (await db.collection('conversations').doc(pid).collection('invites').get()).docs.forEach((d) => invited.push(...(d.data().to || [])));
    (await emailsOfSlackIds(Array.from(new Set(invited)))).forEach((e) => out.add(e));
    out.delete('');
    return Array.from(out);
  }
  // A reply on BOLD.OS: counted, and everyone else in the conversation told: on their Notifications page, and
  // by a Slack DM (pilot conversation-replies).
  const onConversationMessage = onDocumentCreated({ document: 'conversations/{pid}/messages/{mid}', secrets: [SLACK_BOT_TOKEN] }, async (event) => {
    const d = event.data && event.data.data();
    // A thread brought in is counted as it's saved; a proposal's decision is counted, and told, where it's made;
    // a talk with BOLD LLM (functions/bold-llm.js) is counted there, and told to nobody.
    if (!d || d.source === 'slack' || d.source === 'comment' || d.source === 'proposal' || d.source === 'bold-llm') return;
    const pid = event.params.pid, ref = db.collection('conversations').doc(pid);
    // lastAt: when its latest reply came.
    await ref.set({ replies: FieldValue.increment(1), lastAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => {});
    if (!noteFor) return;
    try {
      const post = (await ref.get()).data() || {};
      const who = String(d.createdBy || '').toLowerCase();
      let to = (await peopleIn(pid, post)).filter((e) => e !== who);
      // A private one: only those who can still read it (its readers; who reads it can change, Who can read it).
      // An item's comments that only whoever sees its page reads (`area`): those of them who still do.
      if (post.area) to = (await Promise.all(to.map(async (e) => (await access.can(e, post.area, 'view')) ? e : ''))).filter(Boolean);
      else if (post.private === true) {
        const readers = new Set(post.readers || []), ok = [];
        for (const e of to) if (readers.has(await slackIdForEmail(e).catch(() => ''))) ok.push(e);
        to = ok;
      }
      // The reply itself (conversations.js: #post=<post>&msg=<message> opens it, its branches unfolded).
      const url = messageUrl(pid, post, event.params.mid), tagged = await tellTagged(post, d, url);
      to = to.filter((e) => tagged.indexOf(e) < 0);
      if (!to.length) return;
      // Whose message it answers (the post's, or a reply's): they're told it's a reply to theirs, a kind of
      // its own (conversation-reply-mine, notify-kinds.js); everyone else, that someone replied.
      const parent = String(d.parent || pid);
      const pm = parent === pid ? post : ((await ref.collection('messages').doc(parent).get()).data() || {});
      const mine = String(pm.createdBy || (parent === pid ? (post.broughtBy || {}).email : '') || '').toLowerCase();
      const title = String(post.title || 'a conversation').replace(/[<>|]/g, '');
      const tell = async (list, text, kind) => {
        if (!list.length) return;
        await noteFor(list, { text, href: url, feature: kind, source: 'conversations', about: 'conversation:' + pid });
        for (const e of list) await dmByEmail(SLACK_BOT_TOKEN.value(), e, text, 'conversation-replies', { noNote: true, kind });
      };
      await tell(to.filter((e) => e === mine), '💬 ' + (d.name || 'Someone') + ' replied to your message in “' + title + '”: <' + url + '|read it>.', 'conversation-reply-mine');
      await tell(to.filter((e) => e !== mine), '💬 ' + (d.name || 'Someone') + ' replied in “' + title + '”: <' + url + '|read it>.', 'conversation-replies');
    } catch (err){ logger.warn('Telling a conversation’s people of a reply failed', { pid, error: String(err && err.message || err) }); }
  });
  // A new conversation: everyone who can see it is told on their Notifications page (not on Slack): one about a
  // project, its people (its Conversations tab, a card's comments); otherwise all who see
  // Conversations, or a private channel's members alone; not whoever started it.
  const onConversationCreated = onDocumentCreated('conversations/{pid}', async (event) => {
    const d = event.data && event.data.data();
    if (!d || !noteFor) return;
    try {
      const pid = event.params.pid, starter = String(d.createdBy || (d.broughtBy || {}).email || '').toLowerCase();
      let to = [], followers = [];
      // Started private on the site: its starter chose whether to tell (an invitation, onConversationInvite).
      if (d.private === true && d.source === 'site') return;
      // A board card's, made by its page being opened: nothing's been said; its replies are told as they come.
      if (d.opened === true) return;
      // An item's first comment (functions/item-kinds.js): whose it is, not everyone who sees Conversations.
      const it = d.from && d.from.kind === 'item' ? await itemPeople(d) : null;
      if (it) {
        const who = (d.broughtBy || {}).name || 'Someone', said = String((d.broughtBy || {}).email || '').toLowerCase();
        const first = (await event.data.ref.collection('messages').doc('cm-0').get()).data() || {}, href = messageUrl(pid, d, 'cm-0');
        const tagged = await tellTagged(d, first, href);
        await noteFor(it.filter((e) => e !== said && tagged.indexOf(e) < 0), { text: '💬 ' + who + ' commented on your ' + (d.from.one || 'page') + ', “' + String(d.title || '').replace(/[<>|]/g, '') + '”.', href,
          feature: 'item-comment', source: 'conversations', about: 'conversation:' + pid });
        return;
      }
      // About a project (its Conversations tab, or a card's comments): its people, not the whole lab, and its followers (told below).
      if (d.project && d.private !== true) {
        const w = (await db.collection('projectWorkspaces').doc(String(d.project)).get()).data() || {};
        to = (w.members || []).map((e) => String(e).toLowerCase());
        for (const e of (w.followers || []).map((x) => String(x).toLowerCase())) if (to.indexOf(e) < 0 && await access.can(e, 'projects', 'view')) followers.push(e);
      } else if (d.private === true) {
        const ids = d.readers || [];
        for (let i = 0; i < ids.length; i += 30) {
          (await db.collection('people').where('slackId', 'in', ids.slice(i, i + 30)).get()).docs.forEach((p) => to.push(String(p.data().email || '').toLowerCase()));
        }
      } else {
        const all = new Set((await db.collection('members').get()).docs.map((m) => m.id.toLowerCase()));
        ((await rolesEmails('pis')) || []).concat((await rolesEmails('admins')) || []).forEach((e) => all.add(String(e).toLowerCase()));
        for (const e of all) if (await access.can(e, 'conversations', 'view')) to.push(e);
      }
      const bringer = String((d.broughtBy || {}).email || '').toLowerCase();
      const others = (e) => e && e !== starter && e !== bringer;
      to = to.filter(others); followers = followers.filter(others);
      const url = PAGE + '#post=' + encodeURIComponent(pid);
      const by = d.source === 'slack' || d.source === 'comment' ? (d.broughtBy || {}).name || 'Someone' : d.name || 'Someone';
      const whence = d.source === 'slack' ? 'brought in from ' + ((d.slack || {}).channelName || 'Slack') + ' by '
        : d.source === 'comment' ? ((d.from || {}).kind === 'card' ? 'on a card in ' + String((d.from || {}).page || 'a project').replace(/[<>|]/g, '') + ', started by '
          : 'made from a comment thread on ' + String((d.from || {}).page || 'a page').replace(/[<>|]/g, '') + ' by ')
        : d.project ? 'about ' + String(d.projectTitle || 'your project').replace(/[<>|]/g, '') + ', started by ' : 'started by ';
      const text = '🗨️ New conversation: “' + String(d.title || '').replace(/[<>|]/g, '') + '”, ' + whence + by + '.';
      const note = { text, href: url, source: 'conversations', about: 'conversation:' + pid, ping: false };
      await noteFor(to, Object.assign({ feature: 'conversation-new' }, note));
      await noteFor(followers, Object.assign({ feature: 'project-followed' }, note));
    } catch (err){ logger.warn('Telling people of a new conversation failed', { error: String(err && err.message || err) }); }
  });

  // A reply in Slack to a thread already moved to Conversations: Slack can't lock a thread, so whoever
  // replied is told, privately, that it lives on BOLD.OS now (pilot conversation-moved). Their reply
  // stays in Slack and isn't copied over. → true if it was such a thread.
  async function nudgeMoved(token, e){
    const thread = threadReplyOf(e);
    if (!thread || !nudgeInThread) return false;
    const id = postIdOf(e.channel, thread), d = (await db.collection('conversations').doc(id).get()).data();
    if (!d || d.source !== 'slack') return false;
    const url = PAGE + '#post=' + encodeURIComponent(id);
    const card = movedCard('nudge', { title: d.title, url, byName: (d.broughtBy || {}).name, replies: d.replies,
      channelName: (d.slack || {}).channelName, private: d.private === true });
    await nudgeInThread(token, 'conversation-moved', Object.assign({ channel: e.channel, user: e.user, thread_ts: thread }, card));
    return true;
  }

  // Who can read a conversation changed by hand (conversations-forum.js, Who can read it › Change; firestore.rules
  // changesWhoReads), and its changer chose to tell (accessTell, asked in the confirmation): those it newly reaches
  // are told on their Notifications page (not on Slack): opened, everyone who sees Conversations and couldn't before;
  // private, the readers added. Not the changer.
  const onConversationAccess = onDocumentUpdated('conversations/{pid}', async (event) => {
    const b = event.data && event.data.before.data(), a = event.data && event.data.after.data();
    if (!a || !b || !noteFor || !a.accessTell || a.accessAt === b.accessAt) return;
    if (a.private === b.private && JSON.stringify(a.readers || []) === JSON.stringify(b.readers || [])) return;
    try {
      const pid = event.params.pid, changer = String(a.accessBy || '').toLowerCase();
      const emailsOf = emailsOfSlackIds;
      const before = new Set(b.private === true ? await emailsOf(b.readers || []) : []);
      let to = [];
      if (a.private === true) {
        const had = new Set(b.private === true ? (b.readers || []) : []);
        to = b.private === true ? await emailsOf((a.readers || []).filter((id) => !had.has(id))) : [];   // open → private reaches nobody new
      } else if (b.private === true) {
        const all = new Set((await db.collection('members').get()).docs.map((m) => m.id.toLowerCase()));
        ((await rolesEmails('pis')) || []).concat((await rolesEmails('admins')) || []).forEach((e) => all.add(String(e).toLowerCase()));
        for (const e of all) if (!before.has(e) && await access.can(e, 'conversations', 'view')) to.push(e);
      }
      to = to.filter((e) => e && e !== changer);
      if (!to.length) return;
      const title = String(a.title || 'a conversation').replace(/[<>|]/g, '');
      const by = String(a.accessByName || 'Someone').replace(/[<>|]/g, '');
      const text = a.private === true ? '🔓 ' + by + ' shared the conversation “' + title + '” with you.' : '🔓 ' + by + ' opened the conversation “' + title + '” to everyone who sees Conversations.';
      await noteFor(to, { text, href: PAGE + '#post=' + encodeURIComponent(pid), feature: 'conversation-new', source: 'conversations', about: 'conversation:' + pid, ping: false });
    } catch (err){ logger.warn('Telling people of a conversation shared with them failed', { error: String(err && err.message || err) }); }
  });

  // An invitation (conversations-forum.js Invite, or a private chat started with people): each invited, but its
  // sender, told on Slack and their Notifications page (pilot conversation-invites); from then on they're in it
  // (peopleIn), so told of its replies. Only those who can read it (firestore.rules checks a private one's readers).
  const onConversationInvite = onDocumentCreated({ document: 'conversations/{pid}/invites/{iid}', secrets: [SLACK_BOT_TOKEN] }, async (event) => {
    const d = event.data && event.data.data();
    if (!d || !Array.isArray(d.to)) return;
    try {
      const pid = event.params.pid, post = (await db.collection('conversations').doc(pid).get()).data();
      if (!post) return;
      const by = String(d.by || '').toLowerCase();
      const to = (await emailsOfSlackIds(d.to.slice(0, 50))).filter((e) => e !== by);
      const url = PAGE + '#post=' + encodeURIComponent(pid);
      const text = '📨 ' + String(d.byName || 'Someone').replace(/[<>|]/g, '') + ' invited you to the conversation “' + String(post.title || 'a conversation').replace(/[<>|]/g, '') + '”' +
        (post.private === true ? ' (private)' : '') + ': <' + url + '|join in>.';
      for (const e of to) await dmByEmail(SLACK_BOT_TOKEN.value(), e, text, 'conversation-invites');
    } catch (err){ logger.warn('Telling people of an invitation to a conversation failed', { error: String(err && err.message || err) }); }
  });

  return { slackThread, handleShortcut, onConversationImport, onConversationMessage, onConversationCreated, onConversationAccess, onConversationInvite, syncReaders, nudgeMoved };
};
module.exports.parseSlackLink = parseSlackLink;
module.exports.slackPlain = slackPlain;
module.exports.mayRead = mayRead;
module.exports.isPrivate = isPrivate;
module.exports.threadReplyOf = threadReplyOf;
module.exports.movedCard = movedCard;
module.exports.threadOf = threadOf;
module.exports.slackMarkdown = slackMarkdown;
module.exports.mrkdwnToMarkdown = mrkdwnToMarkdown;
module.exports.postIdOf = postIdOf;
