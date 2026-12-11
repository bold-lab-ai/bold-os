/* A pull request's preview (docs/PREVIEWS.md). Only in a preview's build (BOLD_PREVIEW, src/_data/site.js):
   the live site never loads it. After the Firebase SDK and before bold.js, so nothing has read or
   called anything yet. window.BOLD_PREVIEW: { pr, db, functions }
   - db '': the pull request only changes pages: the real data, as on the live site. Just the bar.
   - db 'pr-201': its own copy of the data. Reads and writes go to it; a function the pull request
     changes (functions, in lowercase) is its own, pr201-<name>; any other is base-<name>, told the copy. */
(function(){
  var P = window.BOLD_PREVIEW;
  if (!P) return;

  function bar(){
    var el = document.createElement('div');
    el.id = 'previewBar';
    el.setAttribute('role', 'note');
    el.style.cssText = 'position:fixed;left:50%;bottom:12px;transform:translateX(-50%);z-index:9999;max-width:calc(100% - 24px);box-sizing:border-box;padding:6px 14px;border-radius:999px;font:600 13px/1.4 Cabin,sans-serif;color:#fff;background:' + (P.db ? '#2f5d50' : '#9a3412');
    var a = document.createElement('a');
    a.href = 'https://github.com/bold-lab-ai/bold-os/pull/' + P.pr;
    a.textContent = 'Preview of #' + P.pr;
    a.style.color = 'inherit';
    el.appendChild(a);
    el.appendChild(document.createTextNode(P.db ? ' · a copy of the data: nothing here reaches BOLD.OS or anyone' : ' · real data: what you do here is real'));
    document.body.appendChild(el);
  }
  if (document.body) bar(); else document.addEventListener('DOMContentLoaded', bar);

  if (!P.db) return;
  // If any of this can't be done, stop: the page must never fall back on the real data.
  function stop(why){
    var no = function(){ throw new Error('This preview can’t reach its copy of the data: ' + why); };
    if (window.firebase) { firebase.firestore = no; firebase.initializeApp = no; firebase.app = no; }
    console.error('[Preview]', why);
  }
  try {
    if (!/^pr-[1-9]\d{0,5}$/.test(P.db)) throw new Error('"' + P.db + '" isn’t a preview’s database');
    firestoreOn(P.db);
    functionsOn(P.db);
    noUploads();
  } catch (e){ stop(e && e.message || String(e)); }

  // The compat SDK has no way to name a database, so this goes through its insides (tests/preview-sdk.test.cjs
  // fails if a new SDK changes them; site.js pins the version).
  function firestoreOn(db){
    var plain = firebase.firestore, Firestore = plain.Firestore, one = null;
    if (typeof Firestore !== 'function') throw new Error('no Firestore in the SDK');
    var none = { enableIndexedDbPersistence: function(){ return Promise.resolve(); }, enableMultiTabIndexedDbPersistence: function(){ return Promise.resolve(); }, clearIndexedDbPersistence: function(){ return Promise.resolve(); } };
    var named = function(app){
      if (one) return one;
      app = app || firebase.app();
      var modular = app._delegate.container.getProvider('firestore').getImmediate({ identifier: db });
      if (!modular || !modular._databaseId || modular._databaseId.database !== db) throw new Error('the SDK opened another database');
      return (one = new Firestore(app, modular, none));
    };
    Object.keys(plain).forEach(function(k){ named[k] = plain[k]; });
    firebase.firestore = named;
    if (firebase.firestore !== named) throw new Error('the SDK’s Firestore can’t be replaced');
  }

  // httpsCallable('projectWorkspace') → this preview's own, or the shared one on its copy.
  function functionsOn(db){
    var Functions = firebase.functions && firebase.functions.Functions;
    if (!Functions || !Functions.prototype.httpsCallableFromURL) throw new Error('no callables by address in the SDK');
    var changed = (P.functions || []).map(function(n){ return String(n).toLowerCase(); });
    Functions.prototype.httpsCallable = function(name, options){
      var n = String(name).toLowerCase(), own = changed.indexOf(n) !== -1;
      return this.httpsCallableFromURL('https://europe-west2-' + window.BOLD_CONFIG.projectId + '.cloudfunctions.net/' +
        (own ? db.replace('-', '') + '-' + n : 'base-' + n) + '?db=' + encodeURIComponent(db), options);
    };
  }

  // Files are in one place for the live site and every preview: none are added or removed from here.
  function noUploads(){
    var R = firebase.storage && firebase.storage.Reference;
    if (!R) return;
    ['put', 'putString', 'delete', 'updateMetadata'].forEach(function(k){
      R.prototype[k] = function(){ return Promise.reject(new Error('Files can’t be added or removed in a preview.')); };
    });
  }
})();
