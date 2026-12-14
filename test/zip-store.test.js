// Dig: the archive of your files is a plain zip that zip tools open and Dig reads back
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Z = require('../zip-store');

test('zip-store: round trip, a standard crc, and unzip -t accepts it', () => {
  assert.strictEqual(Z.crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const song = new Uint8Array(5000).map((_, i) => i % 251);
  const entries = [{ name: 'dig-archive.json', data: new TextEncoder().encode('{"v":1}') }, { name: 'songs/é local.mp3', data: song }];
  const bytes = Buffer.concat(Z.makeZipParts(entries));
  const back = Z.readZip(bytes);
  assert.deepStrictEqual(back.map((e) => e.name), ['dig-archive.json', 'songs/é local.mp3']);
  assert.deepStrictEqual(Buffer.from(back[1].data), Buffer.from(song));
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zip-')), 'a.zip');
  fs.writeFileSync(file, bytes);
  try { execFileSync('unzip', ['-tq', file]); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  assert.throws(() => Z.readZip(new Uint8Array(10)), /not a zip/);
});
