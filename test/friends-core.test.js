const test = require('node:test');
const assert = require('node:assert');
const F = require('../friends-core');

test('friend codes: cleaned like link codes, own alphabet only', () => {
  assert.strictEqual(F.cleanCode('k7m2-9qxp'), 'K7M29QXP');
  assert.ok(F.validCode('K7M29QXP'));
  assert.ok(!F.validCode('K7M29QX'));
  assert.ok(!F.validCode('K7M29QX1')); // 1 isn't in the alphabet
  const code = F.newCode((n) => Uint8Array.from({ length: n }, (_, i) => i * 37));
  assert.ok(F.validCode(code));
  assert.strictEqual(F.showCode('K7M29QXP'), 'K7M2-9QXP');
});

test('incoming playlists: bad ids, times and covers are dropped', () => {
  assert.strictEqual(F.cleanIncoming({ sid: 'nothex!', t: 5 }), null);
  assert.strictEqual(F.cleanIncoming({ sid: 'abcdef0123456789', t: 0 }), null);
  const inc = F.cleanIncoming({ sid: 'abcdef0123456789', t: 5, name: 'Mix', cover: 'javascript:alert(1)', tracks: [{ id: 'a' }, null] });
  assert.strictEqual(inc.cover, '');
  assert.deepStrictEqual(inc.tracks, [{ id: 'a' }]);
  assert.strictEqual(F.cleanIncoming({ sid: 'abcdef0123456789', t: 5, cover: 'data:image/jpeg;base64,AAAA' }).cover, 'data:image/jpeg;base64,AAAA');
});

test('a shared playlist: new ones are added, newer edits win, older ones are ignored', () => {
  const sid = 'abcdef0123456789';
  const mine = { id: 'pl_1', name: 'Mine', tracks: [] };
  const first = F.applyShared([mine], F.cleanIncoming({ sid, t: 10, name: 'Road trip', cover: 'https://x/y.jpg', tracks: [{ id: 'a' }] }), 'AAAA2222', 0, () => 'pl_new');
  assert.strictEqual(first.id, 'pl_new');
  assert.strictEqual(first.list.length, 2);
  assert.deepStrictEqual(first.list[1].shared, { sid, with: ['AAAA2222'] });
  assert.strictEqual(first.list[1].cover, 'https://x/y.jpg');

  // their cover was removed and a song added: both come through, the local id stays
  const next = F.applyShared(first.list, F.cleanIncoming({ sid, t: 20, name: 'Road trip!', tracks: [{ id: 'a' }, { id: 'b' }] }), 'AAAA2222', 10, () => 'unused');
  assert.strictEqual(next.id, 'pl_new');
  assert.strictEqual(next.list[1].name, 'Road trip!');
  assert.ok(!('cover' in next.list[1]));
  assert.strictEqual(next.list[1].tracks.length, 2);
  assert.deepStrictEqual(next.list[1].shared.with, ['AAAA2222']);

  // our copy is as new: nothing changes
  assert.strictEqual(F.applyShared(next.list, F.cleanIncoming({ sid, t: 20, name: 'Old' }), 'AAAA2222', 20, () => 'x'), null);
  assert.strictEqual(next.list[0], mine);
});
