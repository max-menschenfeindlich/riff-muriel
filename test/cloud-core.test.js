// Dig: the account's pure parts
const test = require('node:test');
const assert = require('node:assert');
const C = require('../cloud-core');

test('usernames and their sign-in email', () => {
  assert.ok(C.validUsername('@Max_01'));
  assert.ok(!C.validUsername('ab'));
  assert.ok(!C.validUsername('max menschen'));
  assert.strictEqual(C.emailFor(' @Max_01 '), 'max_01@users.dig-music.app');
});

test('a profile shows playlists without local files, and no empty ones', () => {
  const out = C.publicPlaylists([
    { id: 'a', name: 'Night', tracks: [{ id: 'x', title: 'X', artist: 'Y', platform: 'youtube', thumbnail: 'https://i/x.jpg' }, { id: 'local_1', platform: 'local' }] },
    { id: 'b', name: 'Files', tracks: [{ id: 'local_2', platform: 'local' }] },
  ]);
  assert.deepStrictEqual(out.map((p) => [p.id, p.tracks.length]), [['a', 1]]);
  assert.strictEqual(out[0].tracks[0].thumbnail, 'https://i/x.jpg');
});

test('listening history in the shape of Spotify\'s export, one entry per play', () => {
  const db = { tracks: { 'youtube:x': { t: 'Song', a: 'Artist', al: 'Album', d: 200 } }, days: { '2026-12-01': { k: { 'youtube:x': [2, 300] } } } };
  const out = C.spotifyHistory(db);
  assert.strictEqual(out.length, 2);
  assert.deepStrictEqual([out[0].ts, out[0].ms_played, out[0].master_metadata_track_name, out[0].master_metadata_album_artist_name, out[0].master_metadata_album_album_name], ['2026-12-01T12:00:00Z', 150000, 'Song', 'Artist', 'Album']);
});

test('top artists and the musical match between two friends', () => {
  const h = [{ artist: 'Drake' }, { artist: 'drake, Future' }, { artist: 'SpaceGhostPurrp' }, { artist: 'Unknown artist' }, {}];
  assert.deepStrictEqual(C.topArtists(h), ['Drake', 'SpaceGhostPurrp']);
  assert.deepStrictEqual(C.musicalMatch(['Drake', 'Future'], ['future', 'drake']), { score: 100, shared: ['Drake', 'Future'] });
  assert.deepStrictEqual(C.musicalMatch(['Drake'], []), { score: 0, shared: [] });
  const m = C.musicalMatch(['A', 'B', 'C', 'D'], ['a', 'x', 'y', 'z']);
  assert.strictEqual(m.score, 50);
  assert.deepStrictEqual(m.shared, ['A']);
});
