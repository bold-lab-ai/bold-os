// Download a recently saved draft with its owner's normal Firestore sign-in.
window.BoldDraftExport = (function(){
  'use strict';
  const validId = /^[A-Za-z0-9]{20}$/;
  const fields = {title: 180, significance: 8000, difficulties: 8000, existing_solutions: 8000, inspiration: 4000, collaborators: 8000};
  const credential = /-----BEGIN [^\n]*PRIVATE KEY-----|\b(?:github_pat_|gh[pousr]_|bold_|sk-|xox[baprs]-|AIza)[A-Za-z0-9_-]{16,}|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|\bBearer\s+\S+|(?:^|[\s?&#])(?:[\w-]*token|password|authorization|handoff(?:_code)?|access[_-]?code|client[_-]?secret|secret|api[_-]?key|x-amz-signature|x-goog-signature|signature)\s*[=:]\s*\S/i;
  const signedParameter = /^(?:token|code|sig|signature|password|credential|secret|key|auth|authorization|handoff|access_token|api_?key|refresh_token|resourcekey|x-amz-.+|x-goog-.+|key-pair-id|googleaccessid)$/i;
  function text(value, limit){
    if (typeof value !== 'string' || Array.from(value).length > limit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\p{Cs}]/u.test(value)) throw Error('This saved draft has a field the Open Intelligence Arenas can’t import.');
    if (credential.test(value)) throw Error('Remove the credential from this draft before downloading it.');
    for (const match of value.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
      let url;
      try { url = new URL(match[0]); } catch (_) { throw Error('Check the link in this draft before downloading it.'); }
      if (url.username || url.password || [...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()].some(k => signedParameter.test(k)))
        throw Error('Remove the private access details from the link before downloading this draft.');
    }
    return value;
  }
  function shaped(src){
    const out = {};
    for (const [key, size] of Object.entries(fields)) out[key] = text(src[key] ?? '', size);
    const category = src.category || (src.benchmark_known === true ? (src.builds_benchmark === true ? 'benchmark' : 'method') : '');
    if (!['', 'method', 'benchmark', 'open_question'].includes(category)) throw Error('This draft has an unknown category.');
    out.category = category;
    for (const key of ['project_ids','parent_ids','related_ids']) {
      const ids = src[key] ?? [];
      if (!Array.isArray(ids) || ids.length > 20 || ids.some(id => typeof id !== 'string' || !/^[A-Za-z0-9_:-]{1,160}$/.test(id)))
        throw Error('This draft has an unsupported problem or project reference.');
      out[key] = ids.map(id => text(id, 160));
    }
    return out;
  }
  function emailFor(user){
    if (!user || !user.uid || user.emailVerified !== true || typeof user.email !== 'string' || !user.email.trim())
      throw Error('Sign in with your verified BOLD account to download your draft.');
    return user.email.trim().toLowerCase();
  }
  async function download(id, currentUser, read, save){
    if (!validId.test(id)) throw Error('Invalid draft ID.');
    const owner = currentUser(), email = emailFor(owner);
    function checkOwner(){
      const now = currentUser();
      if (emailFor(now) !== email || now.uid !== owner.uid) throw Error('Your sign-in changed. Open your draft again.');
    }
    const snap = await read(id, {source: 'server'});
    checkOwner();
    if (!snap.exists || snap.id !== id) throw Error('This saved draft is unavailable.');
    const row = snap.data();
    if (row.email !== email) throw Error('This draft is unavailable for your account.');
    if (!Number.isSafeInteger(row.createdAt) || row.createdAt < 0 || !Number.isSafeInteger(row.updatedAt) ||
        row.updatedAt < row.createdAt || typeof row.done !== 'boolean' || !row.draft || typeof row.draft !== 'object' ||
        !Array.isArray(row.turns) || row.turns.length > 41) throw Error('This saved draft has incomplete metadata.');
    const turns = row.turns.map(turn => {
      if (!turn || !['user','assistant'].includes(turn.role)) throw Error('This draft contains an unsupported conversation turn.');
      return {role: turn.role, content: text(turn.content, 4000)};
    });
    const encoded = new TextEncoder();
    const hash = await crypto.subtle.digest('SHA-256', encoded.encode(email));
    const ownerHash = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
    const json = JSON.stringify({schema: 'bold.sofya.owner-draft.v1', owner_sha256: ownerHash, id: id,
      createdAt: row.createdAt, updatedAt: row.updatedAt, done: row.done, title: text(row.title, 200),
      turns: turns, draft: shaped(row.draft)});
    if (encoded.encode(json).byteLength > 1048576) throw Error('This draft is larger than the 1 MiB transfer limit.');
    checkOwner();
    save(json);
  }
  return {download};
})();
