// Each project's whiteboard (2026-12-04): an Excalidraw room of its own, made when its workspace is
// first synced (whiteboardUrl). Excalidraw keeps a room's drawing end-to-end encrypted: the key is
// the part after the comma, in the link's #fragment, so it never reaches excalidraw.com's servers.
// The project's editors can use their own board instead (ownWhiteboardUrl, the `links` action).
const crypto = require('crypto');

// A new room, as excalidraw.com makes one: a 10-byte hex id and a 128-bit AES-GCM key (base64url, as its JWK `k`).
function newRoom(){
  return 'https://excalidraw.com/#room=' + crypto.randomBytes(10).toString('hex') + ',' + crypto.randomBytes(16).toString('base64url');
}

module.exports = { newRoom };
