'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { uploadOriginHeader } = require('../functions/index.js')._internal;

const request = origin => ({ rawRequest: { headers: { origin } } });

test('Drive upload sessions forward the exact BOLD.OS and local development origins', () => {
  for (const origin of ['https://os.bold-lab.ai', 'https://bold-lab-ai.github.io',
    'http://localhost:8137', 'http://127.0.0.1:8137']) {
    assert.deepEqual(uploadOriginHeader(request(origin)), { Origin: origin });
  }
});

test('Drive uploads omit Origin for other sites, non-exact matches and absent headers', () => {
  for (const origin of ['https://bold-lab.ai', 'https://arena.bold-lab.ai', 'http://os.bold-lab.ai',
    'https://os.bold-lab.ai:8443', 'https://os.bold-lab.ai.example.org', 'https://os.bold-lab.ai/', undefined]) {
    assert.deepEqual(uploadOriginHeader(request(origin)), {});
  }
  assert.deepEqual(uploadOriginHeader({}), {});
});
