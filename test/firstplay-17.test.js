'use strict';

// #17: no yt-dlp process for SoundCloud search, and no second extraction to cache a song that plays.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { searchSoundcloudApi, soundcloudAccountApi, soundcloudAlbumSearchApi, soundcloudAlbumTracksApi } = require('../soundcloud-search');
const { cacheCopyArgs, copyStreamToCache } = require('../cache-copy');

const tc = (protocol, extra = {}) => ({ url: 'https://api-v2.soundcloud.com/media/x', format: { protocol, mime_type: 'audio/mpeg' }, snipped: false, ...extra });
const hit = (id, o = {}) => ({ kind: 'track', id, title: 'Song ' + id, user: { username: 'Artist' }, duration: 200000, permalink_url: `https://soundcloud.com/a/s${id}`, artwork_url: `https://i1.sndcdn.com/a${id}-large.jpg`, policy: 'ALLOW', media: { transcodings: [tc('progressive')] }, ...o });
const respond = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

test('SoundCloud search uses the api and keeps the flat-search shape', async () => {
  const asked = [];
  const out = await searchSoundcloudApi('daft punk', 2, {
    fetch: async (u) => { asked.push(u); return respond({ collection: [hit(1), hit(2), hit(3)] }); },
    clientId: async () => 'CID',
  });
  assert.equal(asked.length, 1);
  assert.match(asked[0], /^https:\/\/api-v2\.soundcloud\.com\/search\/tracks\?q=daft%20punk&limit=6&client_id=CID$/);
  assert.deepEqual(out[0], { id: '1', title: 'Song 1', uploader: 'Artist', duration: 200, thumbnails: [{ url: 'https://i1.sndcdn.com/a1-t500x500.jpg' }], webpage_url: 'https://soundcloud.com/a/s1', url: 'https://soundcloud.com/a/s1', playable: true });
  assert.equal(out.length, 2);
});

test('SoundCloud search leaves out previews and DRM-only songs', async () => {
  const out = await searchSoundcloudApi('x', 10, {
    fetch: async () => respond({ collection: [
      hit(1, { policy: 'SNIP' }),
      hit(2, { media: { transcodings: [tc('progressive', { snipped: true })] } }),
      hit(3, { media: { transcodings: [{ url: 'u', format: { protocol: 'ctr-encrypted-hls' } }] } }),
      hit(4, { media: { transcodings: [tc('hls')] } }),
      { kind: 'playlist', id: 5 },
    ] }),
    clientId: async () => 'CID',
  });
  assert.deepEqual(out.map((t) => t.id), ['4']);
  // Dig: the search page keeps them, marked unplayable (they play from YouTube)
  const all = await searchSoundcloudApi('x', 10, {
    keepUnplayable: true,
    fetch: async () => respond({ collection: [hit(1, { policy: 'SNIP' }), hit(4, { media: { transcodings: [tc('hls')] } }), { kind: 'playlist', id: 5 }] }),
    clientId: async () => 'CID',
  });
  assert.deepEqual(all.map((t) => [t.id, t.playable]), [['1', false], ['4', true]]);
});

test('SoundCloud search reads the client id again once when it is refused, and fails on errors', async () => {
  let cid = 'OLD', resets = 0;
  const out = await searchSoundcloudApi('x', 1, {
    fetch: async (u) => (u.includes('client_id=OLD') ? respond({}, 401) : respond({ collection: [hit(9)] })),
    clientId: async () => cid,
    resetClientId: () => { resets++; cid = 'NEW'; },
  });
  assert.equal(resets, 1);
  assert.equal(out[0].id, '9');
  await assert.rejects(searchSoundcloudApi('x', 1, { fetch: async () => respond({}, 500), clientId: async () => 'C' }));
  await assert.rejects(searchSoundcloudApi('x', 1, { fetch: async () => respond({ nope: 1 }), clientId: async () => 'C' }));
});

test('Dig: a search naming a SoundCloud account lists its uploads first, filtered by the other words', async () => {
  const asked = [];
  const out = await searchSoundcloudApi('SpaceGhostPurrpArchive bloody mary', 5, {
    keepUnplayable: true,
    clientId: async () => 'C',
    fetch: async (u) => {
      asked.push(u);
      if (u.includes('/search/users')) return respond({ collection: [{ id: 77, username: 'SpaceGhostPurrp Archive', permalink: 'spaceghostpurrparchive' }] });
      if (u.includes('/users/77/tracks')) return respond({ collection: [hit(1, { title: 'Bloody Mary (2011)' }), hit(2, { title: 'Other song' }), hit(3, { title: 'BLOODY MARY pt 2' })] });
      return respond({ collection: [hit(3), hit(4)] });
    },
  });
  assert.deepEqual(out.map((t) => t.id), ['1', '3', '4']);
  // no account named in the query: track search only
  const plain = await searchSoundcloudApi('bloody mary', 5, {
    keepUnplayable: true,
    clientId: async () => 'C',
    fetch: async (u) => (u.includes('/search/users') ? respond({ collection: [{ id: 8, username: 'someone', permalink: 'someone' }] }) : respond({ collection: [hit(4)] })),
  });
  assert.deepEqual(plain.map((t) => t.id), ['4']);
  // the account lookup failing never breaks the search
  const failing = await searchSoundcloudApi('x y', 5, { keepUnplayable: true, clientId: async () => 'C', fetch: async (u) => (u.includes('/search/users') ? respond({}, 500) : respond({ collection: [hit(4)] })) });
  assert.deepEqual(failing.map((t) => t.id), ['4']);
});

test('Dig: a SoundCloud account page lists its uploads, unplayable ones marked', async () => {
  const asked = [];
  const { user, tracks } = await soundcloudAccountApi('spaceghostpurrparchive', {
    clientId: async () => 'C',
    fetch: async (u) => {
      asked.push(u);
      if (u.includes('/resolve?')) return respond({ kind: 'user', id: 77, username: 'SpaceGhostPurrp Archive' });
      return respond({ collection: [hit(1), hit(2, { policy: 'SNIP' }), { kind: 'playlist', id: 3 }] });
    },
  });
  assert.equal(user.id, 77);
  assert.match(asked[0], /resolve\?url=https%3A%2F%2Fsoundcloud\.com%2Fspaceghostpurrparchive&client_id=C$/);
  assert.match(asked[1], /\/users\/77\/tracks\?limit=200/);
  assert.deepEqual(tracks.map((t) => [t.id, t.playable]), [['1', true], ['2', false]]);
  await assert.rejects(soundcloudAccountApi('x', { clientId: async () => 'C', fetch: async () => respond({ kind: 'track', id: 1 }) }));
});

test('Dig: account uploads follow every page, past 200', async () => {
  const base = 'https://api-v2.soundcloud.com';
  const { tracks } = await soundcloudAccountApi('arch', {
    clientId: async () => 'C',
    fetch: async (u) => {
      if (u.includes('/resolve?')) return respond({ kind: 'user', id: 7, username: 'Arch' });
      if (u.includes('offset=2')) return respond({ collection: [hit(3)], next_href: null });
      return respond({ collection: [hit(1), hit(2)], next_href: `${base}/users/7/tracks?offset=2&limit=200` });
    },
  });
  assert.deepEqual(tracks.map((t) => t.id), ['1', '2', '3']);
});

test('Dig: SoundCloud albums in search (named account first) and an album fills the songs it only sent as ids', async () => {
  const album = (id, title, o = {}) => ({ id, title, kind: 'playlist', track_count: 2, release_date: '2012-05-01T00:00:00Z', user: { username: 'Arch', avatar_url: 'https://i1.sndcdn.com/av-large.jpg' }, ...o });
  const albums = await soundcloudAlbumSearchApi('arch blackland', {
    clientId: async () => 'C',
    fetch: async (u) => {
      if (u.includes('/search/users')) return respond({ collection: [{ id: 7, username: 'Arch', permalink: 'arch' }] });
      if (u.includes('/users/7/albums')) return respond({ collection: [album(1, 'Blackland Radio'), album(2, 'Other')] });
      return respond({ collection: [album(9, 'Blackland covers'), album(1, 'Blackland Radio')] });
    },
  });
  assert.deepEqual(albums.map((a) => a.id), ['1', '9']);
  assert.deepEqual({ ...albums[0] }, { id: '1', title: 'Blackland Radio', artist: 'Arch', cover: 'https://i1.sndcdn.com/av-t500x500.jpg', year: '2012', trackCount: 2, type: 'Album', source: 'sc' });

  const asked = [];
  const out = await soundcloudAlbumTracksApi('1', {
    clientId: async () => 'C',
    fetch: async (u) => {
      asked.push(u);
      if (u.includes('/playlists/1')) return respond(album(1, 'Blackland Radio', { tracks: [hit(5), { id: 6 }, { id: 4 }] }));
      return respond([hit(4), hit(6, { policy: 'SNIP' })]);
    },
  });
  assert.match(asked[1], /\/tracks\?ids=6,4&client_id=C$/);
  assert.deepEqual(out.tracks.map((t) => [t.id, t.playable]), [['5', true], ['6', false], ['4', true]]);
});

test('cache copy: stream copy first, Opus output, browser user agent for http', () => {
  const a = cacheCopyArgs('https://rr1.googlevideo.com/videoplayback?x=1', '/c/id.temp.opus', 'copy');
  assert.deepEqual(a.slice(a.indexOf('-vn')), ['-vn', '-map', '0:a:0', '-c:a', 'copy', '-f', 'opus', '/c/id.temp.opus']);
  assert.ok(a.includes('-user_agent') && a.includes('-reconnect'));
  const b = cacheCopyArgs('/tmp/in.m4a', '/c/o.opus', 'opus');
  assert.deepEqual(b.slice(b.indexOf('-c:a')), ['-c:a', 'libopus', '-b:a', '128k', '-f', 'opus', '/c/o.opus']);
});

test('cache copy: a 403 goes straight back to the caller (yt-dlp) without converting', async () => {
  const calls = [];
  const { EventEmitter } = require('node:events');
  const spawnFn = (bin, args) => {
    calls.push(args);
    const p = new EventEmitter(); p.stderr = new EventEmitter(); p.kill = () => {};
    setImmediate(() => { p.stderr.emit('data', 'HTTP error 403 Forbidden'); p.emit('close', 1); });
    return p;
  };
  const ok = await copyStreamToCache('ffmpeg', 'https://x/y', path.join(os.tmpdir(), 'nope-17.opus'), { spawnFn });
  assert.equal(ok, false);
  assert.equal(calls.length, 1);
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
test('cache copy with a real ffmpeg: Opus is copied, AAC is converted', { skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc17-'));
  const opusSrc = path.join(dir, 'a.webm'), aacSrc = path.join(dir, 'b.m4a');
  spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=440:d=8', '-c:a', 'libopus', '-b:a', '96k', opusSrc]);
  spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=440:d=8', '-c:a', 'aac', '-b:a', '96k', aacSrc]);
  const out1 = path.join(dir, 'o1.opus'), out2 = path.join(dir, 'o2.opus');
  assert.equal(await copyStreamToCache('ffmpeg', opusSrc, out1, { minBytes: 1000 }), true);
  assert.equal(await copyStreamToCache('ffmpeg', aacSrc, out2, { minBytes: 1000 }), true);
  for (const f of [out1, out2]) assert.match(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', f]).stdout.toString(), /opus/);
  assert.equal(await copyStreamToCache('ffmpeg', path.join(dir, 'missing.webm'), path.join(dir, 'o3.opus'), { minBytes: 1000 }), false);
  assert.equal(fs.existsSync(path.join(dir, 'o3.opus')), false);
  fs.rmSync(dir, { recursive: true, force: true });
});
