// Dig's account, the parts with no network and no DOM: usernames, what a profile shows of your playlists, and
// the listening history in the format of Spotify's own export. cloud.js uses it in the app; test/cloud-core.test.js
// runs it in Node.
(function (root) {
  'use strict';
  // @username: 3-20 of a-z 0-9 _ . (the server checks the same)
  const cleanUsername = (s) => String(s || '').trim().toLowerCase().replace(/^@/, '');
  const validUsername = (s) => /^[a-z0-9_.]{3,20}$/.test(cleanUsername(s));
  // Supabase signs in with an email: one made from the username (email confirmation is off for this project)
  const emailFor = (username) => `${cleanUsername(username)}@users.dig-music.app`;

  const slimTrack = (t) => ({ id: t.id, title: t.title, artist: t.artist, album: t.album || undefined, url: t.url, platform: t.platform, thumbnail: /^https?:/.test(t.thumbnail || '') ? t.thumbnail : undefined, duration: t.duration || undefined });
  // the playlists a profile shows: no local files (nobody else can play them), at most 300 songs each
  function publicPlaylists(playlists, maxSongs = 300) {
    return (Array.isArray(playlists) ? playlists : []).filter((p) => p && p.id && !p.private).map((p) => ({
      id: String(p.id),
      name: String(p.name || 'Playlist').slice(0, 100),
      cover: /^https?:/.test(p.cover || '') ? p.cover : '',
      tracks: (p.tracks || []).filter((t) => t && t.platform !== 'local' && t.id).slice(0, maxSongs).map(slimTrack),
    })).filter((p) => p.tracks.length);
  }

  // Spotify's "Extended streaming history" (Streaming_History_Audio_*.json): one entry per play. Dig keeps
  // plays per day and song, so each play is dated at noon of its day, with the day's minutes shared out.
  function spotifyHistory(db) {
    const out = [];
    const tracks = (db && db.tracks) || {};
    for (const [day, b] of Object.entries((db && db.days) || {}).sort()) {
      for (const [key, [plays, secs]] of Object.entries((b && b.k) || {})) {
        const t = tracks[key];
        if (!t || !plays) continue;
        const ms = Math.round((secs / plays) * 1000) || Math.round((t.d || 0) * 1000);
        for (let i = 0; i < plays; i++) {
          out.push({
            ts: `${day}T12:${String(Math.min(59, i)).padStart(2, '0')}:00Z`,
            platform: 'dig',
            ms_played: ms,
            conn_country: 'ZZ',
            master_metadata_track_name: t.t || null,
            master_metadata_album_artist_name: t.a || null,
            master_metadata_album_album_name: t.al || null,
            spotify_track_uri: null,
            reason_start: 'clickrow',
            reason_end: 'trackdone',
            shuffle: false,
            skipped: false,
            offline: false,
          });
        }
      }
    }
    return out;
  }

  // the artists someone plays most (history: newest first, each play once), for friends' "musical match"
  function topArtists(history, n = 40) {
    const count = new Map();
    for (const t of history || []) {
      const name = t && String(t.artist || '').split(/,|&| feat\.? | ft\.? | x /i)[0].trim();
      if (!name || /unknown|various/i.test(name)) continue;
      const k = name.toLowerCase();
      const c = count.get(k) || { name, n: 0 };
      c.n++; count.set(k, c);
    }
    return [...count.values()].sort((a, b) => b.n - a.n).slice(0, n).map((c) => c.name);
  }
  // how alike two people's artists are, 0..100, and the artists they share (in the first list's order)
  function musicalMatch(mine, theirs) {
    const key = (s) => String(s || '').trim().toLowerCase();
    const a = [...new Set((mine || []).map(key).filter(Boolean))];
    const b = new Set((theirs || []).map(key).filter(Boolean));
    if (!a.length || !b.size) return { score: 0, shared: [] };
    const sharedKeys = a.filter((k) => b.has(k));
    const names = new Map((mine || []).map((s) => [key(s), String(s).trim()]));
    // sqrt keeps a handful of shared favourites from reading as "no match" between two long lists
    const score = Math.round(100 * Math.sqrt(sharedKeys.length / Math.min(a.length, b.size)));
    return { score: Math.min(100, score), shared: sharedKeys.map((k) => names.get(k)) };
  }

  const api = { topArtists, musicalMatch, cleanUsername, validUsername, emailFor, publicPlaylists, spotifyHistory, slimTrack };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DigCloudCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
