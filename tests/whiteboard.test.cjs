const test = require('node:test');
const assert = require('node:assert');
const { newRoom } = require('../functions/whiteboard');

test('each project gets its own Excalidraw room, in the link format excalidraw.com opens', () => {
  const a = newRoom(), b = newRoom();
  // excalidraw.com reads #room=<id>,<key> with /^#room=([a-zA-Z0-9_-]+),([a-zA-Z0-9_-]+)$/.
  const m = /^https:\/\/excalidraw\.com\/#room=([0-9a-f]{20}),([A-Za-z0-9_-]{22})$/.exec(a);
  assert.ok(m, a);
  assert.strictEqual(Buffer.from(m[2], 'base64url').length, 16);   // an AES-128 key
  assert.notStrictEqual(a, b);
});
