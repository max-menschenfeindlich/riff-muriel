// Dig: songs of downloaded playlists / albums are never trimmed by the phone's storage limit
const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');
const path = require('node:path');

test('cache limit trims played songs but keeps downloaded ones, which do not count towards it', () => {
  const MB = 1024 * 1024;
  const files = { 'old.opus': { size: 900 * MB, mtimeMs: 1 }, 'pinned.opus': { size: 5000 * MB, mtimeMs: 0 }, 'new.opus': { size: 900 * MB, mtimeMs: 9 } };
  for (let i = 0; i < 4; i++) files[`keep${i}.opus`] = { size: 10 * MB, mtimeMs: 10 + i };
  const removed = [];
  const fs = {
    readdirSync: () => Object.keys(files),
    statSync: (p) => files[path.basename(p)],
    unlinkSync: (p) => { removed.push(path.basename(p)); delete files[path.basename(p)]; },
  };
  const store = { muriel_cache_limit_mb: '1024', muriel_offline_pinned: JSON.stringify(['pinned']) };
  global.localStorage = { getItem: (k) => (k in store ? store[k] : null) };
  global.window = {};
  const orig = Module._load;
  Module._load = function (req, parent, ...rest) { return req === './shims/fs' ? fs : orig.call(this, req, parent, ...rest); };
  try {
    delete require.cache[require.resolve('../mobile/cache-limit.js')];
    require('../mobile/cache-limit.js').enforceCacheLimit();
  } finally { Module._load = orig; }
  assert.deepStrictEqual(removed, ['old.opus']);
  assert.ok(files['pinned.opus']);
});
