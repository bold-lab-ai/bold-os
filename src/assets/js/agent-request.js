// A request for a coding agent subscription on the lab's budget (coding-agents.html; agentRequests/{email},
// firebase/firestore.rules): what the form takes, checked as the rules check it, the list's order and its counts.
// Plain ES5, no dependencies: BoldAgentRequest in the page, loaded with vm by tests/agent-request.test.cjs.
(function(root){
  var MAX = { accountEmail: 200, provider: 120, price: 120 };
  // Pure: what was answered → { value: { sponsored (true | false: they already have an account BOLD pays for),
  // accountEmail (lower case), provider, price } } or { error, field }.
  function normalize(f){
    f = f || {};
    if (f.sponsored !== true && f.sponsored !== false) return { error: 'Say whether you already have an account sponsored by BOLD.', field: 'sponsored' };
    var accountEmail = String(f.accountEmail || '').trim().toLowerCase();
    var provider = String(f.provider || '').trim(), price = String(f.price || '').trim();
    if (!accountEmail) return { error: 'Give the university email the account is under.', field: 'accountEmail' };
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(accountEmail) || accountEmail.length > MAX.accountEmail) return { error: 'That doesn’t look like an email address.', field: 'accountEmail' };
    if (!provider) return { error: 'Say which model provider.', field: 'provider' };
    if (provider.length > MAX.provider) return { error: 'Keep the provider under ' + MAX.provider + ' characters.', field: 'provider' };
    if (!price) return { error: 'Give the price of the subscription.', field: 'price' };
    if (price.length > MAX.price) return { error: 'Keep the price under ' + MAX.price + ' characters.', field: 'price' };
    return { value: { sponsored: f.sponsored, accountEmail: accountEmail, provider: provider, price: price } };
  }
  // Pure: the list as shown: the reader's own first, then the newest.
  function sorted(list, me){
    me = String(me || '').toLowerCase();
    var mine = function(q){ return !!(q.by && String(q.by.email || '').toLowerCase() === me); };
    return (list || []).slice().sort(function(a, b){
      return (mine(b) ? 1 : 0) - (mine(a) ? 1 : 0) || (b.at || 0) - (a.at || 0);
    });
  }
  // Pure: how many asked for each provider, most first ("Anthropic" and "anthropic " as one) → [{ provider, n }].
  function byProvider(list){
    var seen = {}, out = [];
    (list || []).forEach(function(q){
      var name = String(q.provider || '').trim().replace(/\s+/g, ' '), key = name.toLowerCase();
      if (!key) return;
      if (!seen[key]) { seen[key] = { provider: name, n: 0 }; out.push(seen[key]); }
      seen[key].n++;
    });
    return out.sort(function(a, b){ return b.n - a.n || a.provider.localeCompare(b.provider); });
  }
  // Pure: how many already have an account sponsored by BOLD.
  function sponsoredCount(list){ return (list || []).filter(function(q){ return q && q.sponsored === true; }).length; }
  root.BoldAgentRequest = { MAX: MAX, normalize: normalize, sorted: sorted, byProvider: byProvider, sponsoredCount: sponsoredCount };
})(typeof self !== 'undefined' ? self : this);
