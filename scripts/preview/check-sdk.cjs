'use strict';
// node check-sdk.cjs <folder with the firebase package installed>: whether preview.js still works with that SDK.
// It relies on the SDK's insides, so run this before changing site.js firebaseSdkVersion (docs/PREVIEWS.md).
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), assert = require('node:assert');
const at = (m) => require(path.resolve(process.argv[2], 'node_modules/firebase/compat', m));
const loaded = at('app'), firebase = loaded.default || loaded;
at('auth'); at('firestore'); at('functions'); at('storage');
const body = { appendChild(){} }, el = () => ({ style: {}, setAttribute(){}, appendChild(){} });
const window = { firebase, BOLD_CONFIG: { projectId: 'bold-d7ff2' }, BOLD_PREVIEW: { pr: 201, db: 'pr-201', functions: ['projectworkspace'] } };
const errors = [];
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../src/assets/js/preview.js'), 'utf8'),
  { window, firebase, document: { body, createElement: el, createTextNode: String }, console: { error: (...a) => errors.push(a.join(' ')) } });
assert.deepStrictEqual(errors, []);
const app = firebase.initializeApp({ projectId: 'bold-d7ff2', apiKey: 'x', appId: 'x', storageBucket: 'x' });
const db = firebase.firestore(app);
assert.strictEqual(db._delegate._databaseId.database, 'pr-201');
assert.strictEqual(db.collection('a').doc('b').firestore._delegate._databaseId.database, 'pr-201');
assert.ok(firebase.firestore.FieldValue.serverTimestamp() && firebase.firestore.Timestamp.now());
const urls = [], F = app.functions('europe-west2').constructor.prototype, real = F.httpsCallableFromURL;
F.httpsCallableFromURL = function(u){ urls.push(u); return real.apply(this, arguments); };
app.functions('europe-west2').httpsCallable('projectWorkspace'); app.functions('europe-west2').httpsCallable('myRequests');
assert.deepStrictEqual(urls, ['https://europe-west2-bold-d7ff2.cloudfunctions.net/pr201-projectworkspace?db=pr-201', 'https://europe-west2-bold-d7ff2.cloudfunctions.net/base-myrequests?db=pr-201']);
app.storage().ref('x').putString('x').then(() => { throw new Error('it uploaded'); }, (e) => {
  assert.match(e.message, /preview/); console.log('preview.js works with Firebase ' + firebase.SDK_VERSION); process.exit(0);
});
