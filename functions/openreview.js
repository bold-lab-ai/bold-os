// Public invitation metadata only. The request never needs a paper, profile or token.
const ID = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\/-\/[A-Za-z0-9._-]+$/;

function field(key, spec){
  const p = spec?.value?.param || {};
  // Some venues express a character limit as a simple regex. Never execute a venue's regex.
  const length = /^\^\.\{\d+,(\d+)\}\$$/.exec(p.regex || '');
  return {
    key, label: p.fieldName || key.replace(/_/g, ' '), description: spec?.description || '',
    type: p.type || '', required: !p.optional, order: spec?.order ?? Number.MAX_SAFE_INTEGER,
    maxLength: p.maxLength || (length ? Number(length[1]) : null),
    options: (Array.isArray(p.enum) ? p.enum : []).map(x => String(x?.description || x?.value || x)),
    extensions: p.extensions || [], maxSize: p.maxSize || null
  };
}

function schema(inv){
  const content = inv?.edit?.note?.content;
  if (!content || Array.isArray(content) || typeof content !== 'object') return null;
  const fields = Object.entries(content).filter(([, spec]) => spec?.value?.param && !spec.value.param.hidden && !('const' in spec.value.param))
    .map(([key, spec]) => field(key, spec)).sort((a, b) => a.order - b.order);
  return fields.length ? { id: inv.id, opens: inv.cdate || null, due: inv.duedate || null, expires: inv.expdate || null, fields } : null;
}

module.exports = function({ signedInEmail, access, HttpsError, fetchImpl = fetch }){
  return async request => {
    const email = signedInEmail(request);
    await access.requireAccess(email, 'ml-cycle', 'view');
    const id = request.data?.invitationId;
    if (typeof id !== 'string' || id.length > 300 || !ID.test(id))
      throw new HttpsError('invalid-argument', 'Check the venue’s OpenReview invitation ID.');
    let result;
    try {
      const res = await fetchImpl('https://api2.openreview.net/invitations?expired=true&id=' + encodeURIComponent(id),
        { redirect: 'error', signal: AbortSignal.timeout(8000) });
      if (res.ok) result = schema((await res.json()).invitations.find(inv => inv.id === id));
      else if (![400, 403, 404].includes(res.status)) throw new Error();
    } catch {
      throw new HttpsError('unavailable', 'OpenReview could not be reached. Try again later.');
    }
    if (!result) throw new HttpsError('not-found', 'No public submission form was found for this invitation.');
    return result;
  };
};
module.exports.schema = schema;
