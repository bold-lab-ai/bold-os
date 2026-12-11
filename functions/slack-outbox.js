'use strict';

// Slack, pretended, in the emulator (AGENTS.md "Developing a Slack feature"). When the
// functions run in the Firebase emulator (FUNCTIONS_EMULATOR, or SLACK_OUTBOX=on in a
// test), nothing reaches Slack: every call to slack.com/api is written to the emulator's
// `slackOutbox` collection ({ method, args, at }) and answered as Slack would, enough for
// the code to carry on:
// - channels: every name the data uses (projects' channels, the groups' and boards'
//   settings) exists, with the id C-<name>;
// - people: whoever is in `people` has their slackId (else U-<email>), and a DM opens D-<id>;
// - everything else: { ok: true } with a timestamp.
// A feature's agent reads `slackOutbox` to check what would have been sent, and to whom.
// A pull request's preview pretends it the same way, each call in its own copy of the database.
const preview = require('./preview-db');
module.exports = function install(base){
  const on = process.env.FUNCTIONS_EMULATOR === 'true' || process.env.SLACK_OUTBOX === 'on' || preview.isPreview();
  const db = { collection: (name) => (preview.current() ? preview.named(preview.current()) : base).collection(name) };
  if (!on || global.__slackOutbox) return false;
  global.__slackOutbox = true;
  const realFetch = global.fetch;
  const ok = (x) => ({ ok: true, status: 200, json: async () => Object.assign({ ok: true }, x), text: async () => JSON.stringify(Object.assign({ ok: true }, x)) });

  async function channelNames(){
    const names = new Set(['general', 'all-active-projects']);
    const add = (v) => String(v || '').split(/[\s,]+/).map((n) => n.replace(/^#/, '').toLowerCase()).filter(Boolean).forEach((n) => names.add(n));
    (await db.collection('projectWorkspaces').get()).docs.forEach((d) => { const w = d.data(); add(w.slackChannel); ((w.work || {}).channels || []).forEach(add); });
    const g = (await db.collection('settings').doc('groups').get()).data() || {};
    Object.values(g.channels || {}).forEach(add); Object.values(g.roleChannels || {}).forEach(add);
    return Array.from(names);
  }
  async function personBy(field, value){
    const s = await db.collection('people').where(field, '==', value).limit(1).get();
    return s.empty ? null : s.docs[0].data();
  }

  global.fetch = async function(url, opts){
    const u = String(url && url.url || url);
    if (!u.startsWith('https://slack.com/api/')) return realFetch(url, opts);
    const parsed = new URL(u), method = parsed.pathname.replace('/api/', '');
    let args = Object.fromEntries(parsed.searchParams);
    if (opts && opts.body) {
      try { args = Object.assign(args, JSON.parse(opts.body)); }
      catch (e) { try { args = Object.assign(args, Object.fromEntries(new URLSearchParams(String(opts.body)))); } catch (x) {} }
    }
    await db.collection('slackOutbox').add({ method, args, at: Date.now() });
    switch (method) {
      case 'conversations.list': {
        const saved = (await db.collection('slackMockChannels').get()).docs.map(x => ({id:x.id,...x.data()}));
        const channels = (await channelNames()).map(n => saved.find(x => x.id === 'C-' + n || x.name === n) || {id:'C-'+n,name:n,is_member:n==='general'});
        saved.forEach(c => { if(!channels.some(x => x.id===c.id))channels.push(c); });
        return ok({channels:[...new Map(channels.map(c=>[c.id,c])).values()],response_metadata:{next_cursor:''}});
      }
      case 'conversations.create': {
        const exists=(await db.collection('slackMockChannels').where('name','==',args.name).get()).docs;
        if(exists.length || (await channelNames()).includes(args.name))return {ok:true,status:200,json:async()=>({ok:false,error:'name_taken'})};
        const id='C-mock-'+require('node:crypto').randomBytes(8).toString('hex');
        const channel={name:args.name,is_private:!!args.is_private,is_member:true,members:['U-bold-os']};
        await db.collection('slackMockChannels').doc(id).set(channel);return ok({channel:{id,...channel}});
      }
      case 'conversations.rename': {
        const ref=db.collection('slackMockChannels').doc(args.channel), snap=await ref.get();
        let channel=snap.data();
        if(!channel){
          const old=String(args.channel).replace(/^C-/,''), ws=(await db.collection('projectWorkspaces').where('slackChannel','==','#'+old).get()).docs[0];
          if(!ws)return {ok:true,status:200,json:async()=>({ok:false,error:'channel_not_found'})};
          const ids=[];for(const e of ws.data().members || []){const p=await personBy('email',e);if(p?.slackId)ids.push(p.slackId);}
          channel={name:old,is_private:true,members:['U-bold-os',...ids]};
        }
        const collision=(await db.collection('slackMockChannels').where('name','==',args.name).get()).docs.find(x=>x.id!==args.channel);
        if(collision)return {ok:true,status:200,json:async()=>({ok:false,error:'name_taken'})};
        channel.name=args.name;await ref.set(channel);return ok({channel:{id:args.channel,...channel}});
      }
      case 'conversations.invite': case 'conversations.kick': {
        const ref=db.collection('slackMockChannels').doc(args.channel), snap=await ref.get();
        if(snap.exists){const members=new Set(snap.data().members || []);if(method==='conversations.invite')String(args.users).split(',').forEach(x=>members.add(x));else members.delete(args.user);await ref.update({members:[...members]});}
        return ok({channel:{id:args.channel}});
      }
      case 'conversations.open': {
        const users = String(args.users || '');
        return ok({ channel: { id: 'D-' + users } });
      }
      case 'users.lookupByEmail': {
        const p = await personBy('email', String(args.email || '').toLowerCase());
        return ok({ user: { id: (p && p.slackId) || 'U-' + args.email, profile: { email: args.email } } });
      }
      case 'users.info': case 'users.profile.get': {
        const p = await personBy('slackId', String(args.user || ''));
        return ok({ user: { id: args.user, name: (p && p.name) || 'someone', profile: { email: p && p.email, real_name: p && p.name } }, profile: { email: p && p.email, real_name: p && p.name } });
      }
      case 'users.list': {
        const people = (await db.collection('people').get()).docs.map((d) => d.data());
        return ok({ members: people.map((p) => ({ id: p.slackId || 'U-' + p.email, real_name: p.name, profile: { email: p.email, real_name: p.name } })), response_metadata: { next_cursor: '' } });
      }
      case 'auth.test':
        return ok({ user: 'BOLD OS', user_id: 'U-bold-os', team_id: 'T-bold', url: 'https://bold-lab.slack.com/' });
      // A thread to bring into Conversations (slack-thread.js): C-private-… is a private channel whose
      // members are everyone in `people` but those with "outsider" in their email; D… is a DM.
      case 'conversations.info': {
        const c = String(args.channel || '');
        const saved=await db.collection('slackMockChannels').doc(c).get();
        if(saved.exists)return ok({channel:{id:c,...saved.data()}});
        return ok({ channel: { id: c, name: c.replace(/^C-?/, '').toLowerCase() || 'general', is_im: /^D/.test(c), is_private: /^C-?(PRIVATE|proj-|pan-)/i.test(c) } });
      }
      // …WITHOUT<Slack id> at its end leaves that person out (a private channel someone isn’t in).
      case 'conversations.members': {
        const saved=await db.collection('slackMockChannels').doc(String(args.channel)).get();
        if(saved.exists)return ok({members:saved.data().members || [],response_metadata:{next_cursor:''}});
        const without = (/WITHOUT(U[A-Z0-9]+)$/i.exec(String(args.channel || '')) || [])[1] || '';
        const people = (await db.collection('people').get()).docs.map((d) => d.data()).filter((p) => !/outsider/.test(p.email || '') && p.slackId !== without);
        return ok({ members: people.map((p) => p.slackId || 'U-' + p.email), response_metadata: { next_cursor: '' } });
      }
      case 'conversations.replies': {
        const people = (await db.collection('people').get()).docs.map((d) => d.data()).slice(0, 3);
        const id = (i) => (people[i % people.length] || {}).slackId || 'U-someone', t = Math.floor(Date.now() / 1000) - 7200;
        return ok({ messages: [
          { ts: t + '.000100', user: id(0), text: 'Should we move the group meeting to Thursdays? Tuesdays clash with two reading groups.', blocks: [{ type: 'rich_text', elements: [
            { type: 'rich_text_section', elements: [{ type: 'text', text: 'Should we move the group meeting to Thursdays?\nTuesdays clash with ' }, { type: 'text', text: 'two', style: { bold: true } }, { type: 'text', text: ' reading groups:\n' }] },
            { type: 'rich_text_list', style: 'bullet', indent: 0, elements: [{ type: 'rich_text_section', elements: [{ type: 'text', text: 'RL reading group' }] }, { type: 'rich_text_section', elements: [{ type: 'text', text: 'World models' }] }] },
            { type: 'rich_text_list', style: 'bullet', indent: 1, elements: [{ type: 'rich_text_section', elements: [{ type: 'text', text: 'run by ' }, { type: 'user', user_id: id(1) }] }] },
            { type: 'rich_text_section', elements: [{ type: 'text', text: 'Options:\n' }] },
            { type: 'rich_text_list', style: 'ordered', indent: 0, elements: [{ type: 'rich_text_section', elements: [{ type: 'text', text: 'Thursday 10:00' }] }, { type: 'rich_text_section', elements: [{ type: 'text', text: 'Thursday 14:00' }] }] },
            { type: 'rich_text_quote', elements: [{ type: 'text', text: 'Mornings are better for most of us' }] },
          ] }] },
          { ts: (t + 600) + '.000200', user: id(1), text: 'Thursdays work for me, <@' + id(0) + '>. Mornings are better than afternoons.' },
          { ts: (t + 1500) + '.000300', user: id(2), text: 'Fine by me too, see <https://example.com/poll|the poll>.' },
        ], response_metadata: { next_cursor: '' } });
      }
      case 'chat.getPermalink':
        return ok({ permalink: 'https://bold-lab.slack.com/archives/' + (args.channel || 'C') + '/p0' });
      default:
        return ok({ ts: String(Date.now() / 1000), channel: args.channel || '' });
    }
  };
  return true;
};
