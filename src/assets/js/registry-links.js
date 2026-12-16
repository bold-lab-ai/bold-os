(function(root){
  'use strict';
  function escape(value){return String(value).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function formatText(value){
    var text=String(value),pattern=/https:\/\/[^\s<>"']+/g,result='',start=0,match;
    while((match=pattern.exec(text))){
      var candidate=match[0].replace(/[),.;]+$/,''),url;
      result+=escape(text.slice(start,match.index));
      try{url=new URL(candidate);}catch(e){url=null;}
      if(url&&url.protocol==='https:'&&!url.username&&!url.password){
        result+='<a href="'+escape(candidate)+'" target="_blank" rel="noopener noreferrer">'+escape(candidate)+'</a>'+escape(match[0].slice(candidate.length));
      }else result+=escape(match[0]);
      start=pattern.lastIndex;
    }
    return result+escape(text.slice(start));
  }
  // Defaults used until an administrator saves the service addresses in Settings › Apps.
  var defaults = Object.freeze({
    arenaUrl: 'https://arena.bold-lab.ai/bold/arenas',
    llmUrl: 'https://chat.bold-lab.ai/',
    autokaggleUrl: 'https://ecc962fa-2f4c-4a3f-96c4-179af273fb7a.k8s.civo.com/',
    autokaggleLiteUrl: 'https://lite.ecc962fa-2f4c-4a3f-96c4-179af273fb7a.k8s.civo.com/lite'
  });
  function serviceUrl(value){
    if (typeof value !== 'string') return '';
    try {
      var url = new URL(value);
      var localDemo = root.BOLD_TEST && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
      if ((!localDemo && url.protocol !== 'https:') || url.username || url.password) return '';
      url.search = '';
      url.hash = '';
      return url.href;
    } catch (e){ return ''; }
  }
  async function loadServiceUrls(){
    var snap = await firebase.firestore(BOLD.getApp()).collection('settings').doc('problemBank').get();
    var saved = snap.exists ? snap.data() : {};
    return {
      arenaUrl: saved.arenaUrl || defaults.arenaUrl,
      llmUrl: saved.llmUrl || defaults.llmUrl,
      autokaggleUrl: saved.autokaggleUrl || defaults.autokaggleUrl,
      autokaggleLiteUrl: saved.autokaggleLiteUrl || defaults.autokaggleLiteUrl
    };
  }
  // Keep all four address keys in Settings. Older installations and saved releases
  // still use the two previous services. New curation is part of the Problem Bank.
  var builtIn = [
    { key: 'arenaUrl', title: 'Open Intelligence Arenas', text: 'Live benchmarks, open scientific specs, and their standings.', bank: true },
    { key: 'llmUrl', title: 'BOLD LLM', text: 'Chat with Sofya, the lab’s own LLM. Conversations are logged for training.' },
    { key: 'autokaggleUrl', title: 'AutoKaggle Full (legacy service)', settingsOnly: true },
    { key: 'autokaggleLiteUrl', title: 'AutoKaggle Lite (legacy service)', settingsOnly: true },
  ];
  // Those this person sees, at their addresses (loadServiceUrls), for the sidebar's Apps.
  function researchApps(urls){
    var b = urls || defaults, bank = BOLD.can('problem-bank', 'view');
    var apps = builtIn.filter(function(x){ return !x.settingsOnly && (bank || !x.bank); }).map(function(x){
      return { title: x.title, url: serviceUrl(b[x.key]), text: x.text || '' };
    }).filter(function(x){ return x.url; });
    if (bank) apps.push({ title: 'AutoKaggle', url: 'problem-new.html', text: 'Define a problem in the Problem Bank.' });
    return apps;
  }
  // Where the Arenas import a problem's draft (problem-new.html), beside the address in Settings.
  function arenaDraftsUrl(urls){
    var u = serviceUrl((urls || defaults).arenaUrl);
    if (!u) return '';
    var url = new URL(u);
    url.pathname = url.pathname.replace(/\/(?:bold(?:\/arenas)?)?\/?$/, '') + '/bold/my-drafts';
    return url.href;
  }
  root.BOLDRegistryLinks={formatText:formatText, defaults:defaults, serviceUrl:serviceUrl, loadServiceUrls:loadServiceUrls, builtIn:builtIn, researchApps:researchApps, arenaDraftsUrl:arenaDraftsUrl};
})(window);
