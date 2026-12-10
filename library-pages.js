// Muriel's library pages, the parts that are plain data: saved albums, followed artists, the Daily Mixes of the
// Spotify-style home and the thumbs up / down they get, and the explicit [E] badge. No DOM, no network: app.js
// draws them, server.js marks explicit songs with the same check, test/library-pages.test.js runs this in Node.
(function (root) {
  // case, accents, spaces and punctuation aside; "NOBODYKNOWS - Topic" is "NobodyKnows" (as in ytm-artist.js)
  // (only Latin accents and emoji/symbol marks go: in Hindi or Arabic the marks are vowels, and "दिल" isn't "दल")
  const fold = (s) => String(s == null ? '' : s).normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f\u20d0-\u20ff\ufe00-\ufe0f]/g, '').replace(/[^\p{L}\p{N}\p{M}]/gu, '');
  const nameKey = (s) => fold(String(s == null ? '' : s).replace(/\s*-\s*Topic$/i, ''));
  const list = (v) => (Array.isArray(v) ? v : []);

  // ---------- saved albums ----------
  // The same album: the same id, or the same title by the same artist (iTunes gives one album another id in
  // another country, so an album saved on a phone in one country is still "saved" on a computer in another).
  function sameAlbum(a, b) {
    if (!a || !b) return false;
    if (a.id && b.id && String(a.id) === String(b.id)) return true;
    return !!fold(a.title) && fold(a.title) === fold(b.title) && nameKey(a.artist) === nameKey(b.artist);
  }
  const isAlbumSaved = (saved, album) => list(saved).some((a) => sameAlbum(a, album));

  // what a saved album keeps: enough to draw its card and open it again, on any linked device
  function albumEntry(album, now = Date.now()) {
    const tracks = Array.isArray(album._tracks) ? album._tracks.length : 0;
    const out = {
      id: String(album.id || ''),
      title: album.title || '',
      artist: album.artist || '',
      cover: album.cover || '',
      type: album.type || 'Album',
      year: album.year || '',
      trackCount: Number(album.trackCount) || tracks,
      savedAt: now,
    };
    if (album.source) out.source = album.source;
    return out;
  }

  // saving puts the album first; saving it again removes it
  function toggleSavedAlbum(saved, album, now = Date.now()) {
    const cur = list(saved);
    if (isAlbumSaved(cur, album)) return { list: cur.filter((a) => !sameAlbum(a, album)), saved: false };
    return { list: [albumEntry(album, now), ...cur], saved: true };
  }

  // ---------- followed artists ----------
  // Several artists can share a name, so a followed artist keeps its YouTube Music channel (`id`) when its page
  // had one. A page knows all the channels its artist answers to (`ids`: its YouTube Music page, its YouTube
  // channel). An artist followed by name only, or a page opened by name only, goes by the name.
  function followMatches(entry, artist) {
    if (!entry || !artist) return false;
    const ids = [artist.id, ...list(artist.ids)].filter(Boolean);
    if (entry.id && ids.length) return ids.includes(entry.id);
    const k = nameKey(artist.name);
    return !!k && nameKey(entry.name) === k;
  }
  const isArtistFollowed = (followed, artist) => list(followed).some((e) => followMatches(e, artist));

  function followEntry(artist, now = Date.now()) {
    const out = { name: String(artist.name || '').trim(), avatar: artist.avatar || '', fans: Number(artist.fans) || 0, followedAt: now };
    if (artist.id) out.id = artist.id;
    return out;
  }

  // following puts the artist first; following again unfollows (every entry that is this artist)
  function toggleFollowArtist(followed, artist, now = Date.now()) {
    const cur = list(followed);
    if (isArtistFollowed(cur, artist)) return { list: cur.filter((e) => !followMatches(e, artist)), followed: false };
    if (!nameKey(artist && artist.name)) return { list: cur, followed: false };
    return { list: [followEntry(artist, now), ...cur], followed: true };
  }

  // The page of a followed artist knows more than the entry (its picture, its channel): the entry learns it.
  // Unchanged entries stay the same objects, so nothing is written (or synced) when there's nothing new.
  function refreshFollowed(followed, artist) {
    let changed = false;
    const out = list(followed).map((e) => {
      if (!followMatches(e, artist)) return e;
      const next = { ...e };
      if (artist.id && !e.id) next.id = artist.id;
      if (artist.avatar && artist.avatar !== e.avatar) next.avatar = artist.avatar;
      if (artist.fans && Number(artist.fans) !== e.fans) next.fans = Number(artist.fans);
      if (artist.name && !e.name) next.name = artist.name;
      const same = Object.keys(next).every((k) => next[k] === e[k]);
      if (same) return e;
      changed = true;
      return next;
    });
    return { list: out, changed };
  }

  // ---------- Daily Mixes ----------
  const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // The artists you play most, spread over up to five mixes (rank 1 in mix 1, rank 2 in mix 2, ...), each artist
  // with its two songs you play most as seeds; the server finds songs like the seeds. The ids carry the day, so
  // a thumbs up or down is asked again for tomorrow's mixes.
  function planMixes(seeds, { day = localDay(), max = 5, normalize = nameKey } = {}) {
    const byArtist = new Map();
    for (const s of list(seeds)) {
      const k = s && s.artist ? normalize(s.artist) : '';
      if (!k) continue;
      if (!byArtist.has(k)) byArtist.set(k, { name: s.artist, tracks: [] });
      byArtist.get(k).tracks.push(s);
    }
    const artists = [...byArtist.values()].map((a) => {
      const top = a.tracks.slice().sort((x, y) => (y.weight || 0) - (x.weight || 0)).slice(0, 2);
      return { name: a.name, tracks: top, weight: top.reduce((n, t) => n + (t.weight || 0), 0) };
    }).sort((a, b) => b.weight - a.weight).slice(0, 15);
    if (artists.length < 4) return [];
    const count = Math.min(max, Math.floor(artists.length / 2));
    const buckets = Array.from({ length: count }, () => ({ artists: [], seeds: [] }));
    artists.forEach((a, rank) => {
      const b = buckets[rank % count];
      b.artists.push(a.name);
      b.seeds.push(...a.tracks);
    });
    return buckets.map((b, i) => ({ id: `daily-mix-${day}-${i + 1}`, title: `Daily Mix ${i + 1}`, artists: b.artists, seeds: b.seeds.slice(0, 6) }));
  }

  // ---------- thumbs up / down on a Daily Mix ----------
  const CAP_TRACKS = 300;
  const CAP_ARTISTS = 150;
  const CAP_RATINGS = 60;
  function cleanFeedback(v) {
    const o = v && typeof v === 'object' ? v : {};
    return {
      likedArtists: list(o.likedArtists).filter((a) => typeof a === 'string' && a.trim()),
      dislikedArtists: list(o.dislikedArtists).filter((a) => typeof a === 'string' && a.trim()),
      likedTracks: list(o.likedTracks).filter((t) => t && typeof t === 'object'),
      dislikedTracks: list(o.dislikedTracks).filter((t) => t && typeof t === 'object'),
      ratingsByMix: o.ratingsByMix && typeof o.ratingsByMix === 'object' && !Array.isArray(o.ratingsByMix) ? o.ratingsByMix : {},
    };
  }
  const isMixRated = (feedback, mixId) => !!(mixId && cleanFeedback(feedback).ratingsByMix[mixId]);

  // A liked mix: its songs and their artists count for more in your taste (My Wave, tomorrow's mixes).
  // A disliked one: its songs, and the artists it brought in, are avoided. The artists the mix was built from
  // are the ones you play most, so "not my taste" never puts them on the avoid list.
  function rateMix(feedback, mix, isLike, trackKey = (t) => `${nameKey(t.artist)}::${fold(t.title)}`) {
    const fb = cleanFeedback(feedback);
    if (!mix || !mix.id) return fb;
    const seedArtists = new Set(list(mix.artists).map(nameKey));
    const tracks = list(mix.tracks).filter((t) => t && t.title);
    const entries = tracks.map((t) => ({ id: t.id || '', title: t.title || '', artist: t.artist || '', key: t.artist && t.title ? trackKey(t) : (t.id || '') }));
    const sameTrack = (a, b) => (a.id && a.id === b.id) || (a.key && a.key === b.key);
    const artistNames = new Map();
    for (const name of [...(isLike ? list(mix.artists) : []), ...tracks.map((t) => t.artist)]) {
      const k = nameKey(name);
      if (!k || (!isLike && seedArtists.has(k)) || artistNames.has(k)) continue;
      artistNames.set(k, String(name).trim());
    }
    const [keepT, dropT] = isLike ? ['likedTracks', 'dislikedTracks'] : ['dislikedTracks', 'likedTracks'];
    const [keepA, dropA] = isLike ? ['likedArtists', 'dislikedArtists'] : ['dislikedArtists', 'likedArtists'];
    fb[dropT] = fb[dropT].filter((t) => !entries.some((e) => sameTrack(t, e)));
    fb[keepT] = [...entries.filter((e) => !fb[keepT].some((t) => sameTrack(t, e))), ...fb[keepT]].slice(0, CAP_TRACKS);
    fb[dropA] = fb[dropA].filter((a) => !artistNames.has(nameKey(a)));
    fb[keepA] = [...[...artistNames.values()].filter((a) => !fb[keepA].some((x) => nameKey(x) === nameKey(a))), ...fb[keepA]].slice(0, CAP_ARTISTS);
    const ratings = Object.entries({ ...fb.ratingsByMix, [mix.id]: isLike ? 'like' : 'dislike' });
    fb.ratingsByMix = Object.fromEntries(ratings.slice(-CAP_RATINGS));
    return fb;
  }

  // what the disliked mixes add to My Wave's avoid list: { keys, artists }
  function feedbackAvoid(feedback) {
    const fb = cleanFeedback(feedback);
    const keys = new Set();
    fb.dislikedTracks.forEach((t) => { if (t.key) keys.add(t.key); if (t.id) keys.add(t.id); });
    return { keys: [...keys], artists: fb.dislikedArtists.slice() };
  }

  // ---------- the explicit [E] badge ----------
  // a marker in a title or album name: "(Explicit)", "[E]", "[18+]", "(Dirty)", "uncensored", "без цензуры"
  const EXPLICIT_TEXT = /\bexplicit\b|[[(]\s*(?:e|18\+|\+18|dirty)\s*[)\]]|\buncensored\b|без\s+цензуры|нецензурн/i;
  const isExplicitText = (s) => !!s && EXPLICIT_TEXT.test(String(s));
  // flagged by the service (YouTube Music's [E], iTunes / Deezer's explicit lyrics) or marked in the title
  function isTrackExplicit(t) {
    if (!t) return false;
    if (t.isExplicit === true || t.explicit === true || t.explicit_lyrics === true || t.explicit_content_lyrics === 1) return true;
    return isExplicitText(t.title) || isExplicitText(t.album);
  }

  // ---------- blocked artists and songs (from Riff 43.1) ----------
  // Never played on their own: skipped when the queue moves on and kept out of My Wave, the mixes and For you.
  // A blocked artist is a name ("Queen" also blocks "Queen & David Bowie"); a blocked song is its id, or its
  // title by the same artist (the same song from another upload).
  const ARTIST_SPLIT = /\s*(?:,|&|\+|\/|;|\bx\b|\bfeat\.?|\bft\.?|\bfeaturing\b)\s*/i;
  const artistsOf = (s) => String(s == null ? '' : s).split(ARTIST_SPLIT).map(nameKey).filter(Boolean);
  function isArtistBlocked(blocked, artist) {
    const keys = new Set(list(blocked).map(nameKey).filter(Boolean));
    if (!keys.size || !artist) return false;
    return keys.has(nameKey(artist)) || artistsOf(artist).some((k) => keys.has(k));
  }
  function blockedSongMatches(entry, track) {
    if (!entry || !track) return false;
    if (entry.id && track.id && String(entry.id) === String(track.id)) return true;
    if (!fold(entry.title) || fold(entry.title) !== fold(track.title)) return false;
    const a = nameKey(entry.artist), b = nameKey(track.artist);
    return !a || !b || a === b;
  }
  const isSongBlocked = (blocked, track) => list(blocked).some((e) => blockedSongMatches(e, track));
  const isTrackBlocked = (blocks, track) => !!track && !!blocks
    && (isSongBlocked(blocks.songs, track) || isArtistBlocked(blocks.artists, track.artist));
  function toggleBlockedArtist(blocked, artist) {
    const name = String(artist == null ? '' : artist).trim().slice(0, 200);
    const cur = list(blocked);
    if (!nameKey(name)) return { list: cur, blocked: false };
    const k = nameKey(name);
    if (cur.some((a) => nameKey(a) === k)) return { list: cur.filter((a) => nameKey(a) !== k), blocked: false };
    return { list: [...cur, name], blocked: true };
  }
  function toggleBlockedSong(blocked, track) {
    const cur = list(blocked);
    if (!track || !fold(track.title)) return { list: cur, blocked: false };
    if (cur.some((e) => blockedSongMatches(e, track))) return { list: cur.filter((e) => !blockedSongMatches(e, track)), blocked: false };
    const entry = { id: track.id ? String(track.id) : '', title: String(track.title).slice(0, 300), artist: String(track.artist || '').slice(0, 300) };
    return { list: [...cur, entry], blocked: true };
  }

  // Dig: one artist under several channel names ("SPG", "SPG Archive", "SPG - Topic", "SPGVEVO") counts once
  const CHANNEL_SUFFIX = /(?:\s*[-–—|:]\s*|\s+|(?<=[a-z\d])(?=VEVO$))[([]?\s*(?:topic|vevo|official|officiel(?:le)?|archives?|channel|tv)\s*[)\]]?$/i;
  function artistGroupName(name) {
    let n = String(name == null ? '' : name).trim();
    for (let i = 0; i < 3; i++) {
      const next = n.replace(CHANNEL_SUFFIX, '').trim();
      if (!next || next === n) break;
      n = next;
    }
    return n;
  }
  const artistGroupKey = (name) => fold(artistGroupName(name));
  const mainArtist = (s) => { const all = String(s == null ? '' : s).trim(); return all.split(ARTIST_SPLIT)[0].trim() || all; }; // "X" is a name, not a separator
  // the same song uploaded twice (two videos, two channels) is one song
  const songGroupKey = (title, artist) => `${artistGroupKey(mainArtist(artist))}::${fold(title)}`;

  // "Go to album": the album search's best match for a song. Its own album name first; with none, the album
  // iTunes lists the song on; always by the song's artist. null when nothing fits (a single, an unknown upload).
  function pickTrackAlbum(albums, track) {
    const artist = artistGroupKey(mainArtist(track && track.artist));
    if (!artist) return null;
    const byArtist = list(albums).filter((a) => {
      const k = artistGroupKey(mainArtist(a && a.artist));
      return a && a.id && k && (k === artist || k.includes(artist) || artist.includes(k));
    });
    const want = fold(String((track && track.album) || '').replace(/\s*[([](?:deluxe|remaster(?:ed)?|expanded|bonus)[^)\]]*[)\]]\s*$/i, ''));
    if (want) {
      const exact = byArtist.find((a) => fold(a.title) === want);
      if (exact) return exact;
      const near = byArtist.find((a) => fold(a.title).startsWith(want) || want.startsWith(fold(a.title)));
      if (near) return near;
    }
    return byArtist[0] || null;
  }

  // ---------- Dig: the Listenlist (songs, albums and artists to listen to later) ----------
  // One entry per thing, whatever list it was added from; the key is what sync.js merges by.
  function listenEntry(kind, x, now = Date.now()) {
    if (!x) return null;
    const str = (v, n = 300) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, n) : '');
    if (kind === 'track') {
      if (!str(x.title)) return null;
      const id = str(x.id, 200);
      const e = { kind, title: str(x.title), artist: str(x.artist), id, platform: str(x.platform, 30) || 'youtube', addedAt: now };
      for (const k of ['url', 'thumbnail', 'album']) if (str(x[k], 2000)) e[k] = str(x[k], 2000);
      if (Number(x.duration) > 0) e.duration = Number(x.duration);
      e.key = `t:${e.platform}:${id || fold(e.title) + '|' + nameKey(e.artist)}`;
      return e;
    }
    if (kind === 'album') {
      if (!str(x.title)) return null;
      const e = { kind, id: str(x.id, 200), title: str(x.title), artist: str(x.artist), cover: str(x.cover, 2000), year: str(x.year, 10), trackCount: Number(x.trackCount) || 0, addedAt: now };
      e.key = `a:${fold(e.title)}|${nameKey(e.artist)}`; // the same album under another country's id is the same album
      return e;
    }
    if (kind === 'artist') {
      const name = str(x.name);
      if (!nameKey(name)) return null;
      const e = { kind, name, id: str(x.id, 200), avatar: str(x.avatar, 2000), addedAt: now };
      e.key = `r:${artistGroupKey(name)}`;
      return e;
    }
    return null;
  }
  const isListed = (listenlist, kind, x) => { const e = listenEntry(kind, x, 0); return !!e && list(listenlist).some((i) => i && i.key === e.key); };
  // adding puts it first; adding again takes it off
  function toggleListen(listenlist, kind, x, now = Date.now()) {
    const cur = list(listenlist);
    const e = listenEntry(kind, x, now);
    if (!e) return { list: cur, listed: false };
    if (cur.some((i) => i && i.key === e.key)) return { list: cur.filter((i) => !i || i.key !== e.key), listed: false };
    return { list: [e, ...cur], listed: true };
  }

  // ---------- Dig: notifications about releases ----------
  // From the albums of the artists you follow and play most: what came out in the last `recentDays`, and what
  // is announced (iTunes lists pre-orders with their future date). Newest first; soonest first.
  function pickReleases(albums, now = Date.now(), recentDays = 45) {
    const fresh = [], soon = [], seen = new Set();
    for (const a of list(albums)) {
      const t = a && Date.parse(a.date || '');
      if (!a || !a.id || !Number.isFinite(t)) continue;
      const k = `${fold(a.title)}|${artistGroupKey(a.artist)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      if (t > now) soon.push({ ...a, when: 'soon' });
      else if (now - t <= recentDays * 864e5) fresh.push({ ...a, when: 'new' });
    }
    fresh.sort((x, y) => Date.parse(y.date) - Date.parse(x.date));
    soon.sort((x, y) => Date.parse(x.date) - Date.parse(y.date));
    return { fresh, soon };
  }

  // ---------- Dig: Spotify CSV exports (Exportify, FreeYourMusic, TuneMyMusic, browser extensions...) ----------
  // One row per song; the columns are found by their names. A "playlist" column splits the file into playlists
  // (rows of "Liked Songs" go to the likes); without one, the whole file is one playlist named after the file,
  // or the likes when the file name says so.
  function csvRows(text) {
    const rows = [];
    let row = [], cell = '', q = false;
    const t = String(text || '').replace(/^\uFEFF/, '');
    const sep = (() => { const head = t.slice(0, t.indexOf('\n') >>> 0); return (head.match(/;/g) || []).length > (head.match(/,/g) || []).length ? ';' : ','; })();
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) {
        if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
      } else if (c === '"') q = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && t[i + 1] === '\n') i++;
        row.push(cell); cell = '';
        if (row.some((x) => x.trim())) rows.push(row);
        row = [];
      } else cell += c;
    }
    row.push(cell);
    if (row.some((x) => x.trim())) rows.push(row);
    return rows;
  }
  const LIKED = /^(liked songs|titres lik[eé]s|titres aim[eé]s|your library|favorites?|favoris|saved tracks|liked)$/i;
  function parseSpotifyCsv(text, fileName = '') {
    const rows = csvRows(text);
    const out = { likes: [], playlists: [] };
    if (rows.length < 2) return out;
    const head = rows[0].map((h) => String(h).trim().toLowerCase());
    const col = (re, not) => head.findIndex((h) => re.test(h) && !(not && not.test(h)));
    const iTitle = col(/^(track name|track|title|song|song name|name|titre|nom)$|track name|song title/);
    const iArtist = col(/artist/, /uri|id$|url/);
    const iAlbum = col(/^album( name)?$|^album$/, /artist|uri|image|url/);
    const iDur = col(/duration|length|dur[eé]e/);
    const iList = col(/^playlist( name)?$|^playlist$|^liste$/);
    if (iTitle < 0 || iArtist < 0) return out;
    const lists = new Map();
    const base = String(fileName).replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    for (const r of rows.slice(1, 50001)) {
      const title = String(r[iTitle] || '').trim().slice(0, 300);
      const artist = String(r[iArtist] || '').split(/\s*[,;]\s*(?=\S)/)[0].replace(/\\,/g, ',').trim().slice(0, 300);
      if (!title || !artist) continue;
      const t = { title, artist };
      if (iAlbum >= 0 && String(r[iAlbum] || '').trim()) t.album = String(r[iAlbum]).trim().slice(0, 300);
      if (iDur >= 0) {
        const d = String(r[iDur] || '').trim();
        const mmss = d.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
        const n = Number(d);
        const secs = mmss ? (mmss[3] ? (+mmss[1]) * 3600 + (+mmss[2]) * 60 + (+mmss[3]) : (+mmss[1]) * 60 + (+mmss[2])) : n > 10000 ? Math.round(n / 1000) : n;
        if (secs > 0 && secs < 86400) t.duration = secs;
      }
      const listName = iList >= 0 ? String(r[iList] || '').trim() : base;
      if (!listName || LIKED.test(listName) || /liked|lik[eé]s|favorit/i.test(iList >= 0 ? '' : listName)) out.likes.push(t);
      else {
        if (!lists.has(listName)) lists.set(listName, []);
        lists.get(listName).push(t);
      }
    }
    for (const [name, tracks] of lists) out.playlists.push({ name: name.slice(0, 200), tracks });
    return out;
  }

  // ---------- Dig: album achievements (the Collection) ----------
  // Minutes listened per album turn its cover silver, gold, then multicolour.
  const ALBUM_TIERS = [{ id: 'silver', min: 500 }, { id: 'gold', min: 1000 }, { id: 'rainbow', min: 10000 }];
  const albumKey = (title, artist) => `${fold(String(title || '').replace(/\s*[([](?:deluxe|remaster(?:ed)?|expanded|bonus)[^)\]]*[)\]]\s*$/i, ''))}|${artistGroupKey(mainArtist(artist))}`;
  function albumTier(minutes) {
    let tier = null;
    for (const t of ALBUM_TIERS) if (minutes >= t.min) tier = t.id;
    const next = ALBUM_TIERS.find((t) => minutes < t.min) || null;
    const prevMin = tier ? ALBUM_TIERS.find((t) => t.id === tier).min : 0;
    return { tier, next: next && next.id, nextMin: next ? next.min : null, progress: next ? Math.max(0, Math.min(1, (minutes - prevMin) / (next.min - prevMin))) : 1 };
  }
  // songs: [{ secs, album, artist, cover }] (album from the song, or '' when unknown) -> albums, most listened first
  function albumAchievements(songs) {
    const by = new Map();
    for (const s of list(songs)) {
      if (!s || !s.album || !(s.secs > 0)) continue;
      const k = albumKey(s.album, s.artist);
      if (!k.split('|')[0] || !k.split('|')[1]) continue;
      const a = by.get(k) || { key: k, title: String(s.album).trim(), artist: artistGroupName(mainArtist(s.artist)), cover: '', secs: 0, best: 0, plays: 0, songs: 0, keys: [] };
      a.secs += s.secs;
      a.plays += Number(s.plays) || 0;
      a.songs += 1;
      if (s.key) a.keys.push(String(s.key));
      if (s.cover && s.secs > a.best) { a.best = s.secs; a.cover = s.cover; } // the most played song's picture
      by.set(k, a);
    }
    return [...by.values()].map(({ best, ...a }) => { const minutes = Math.floor(a.secs / 60); return { ...a, minutes, ...albumTier(minutes) }; })
      .sort((x, y) => y.secs - x.secs);
  }

  // Dig: the Wikipedia article of an album, from a search's results: one whose title is the album's name
  // (allowing "(album)", "(album de X)", "(X album)"); none when only unrelated pages came back
  function pickWikiArticle(results, albumTitle) {
    const want = fold(String(albumTitle || '').replace(/\s*[([](?:deluxe|remaster(?:ed)?|expanded|bonus)[^)\]]*[)\]]\s*$/i, ''));
    if (!want) return null;
    for (const r of list(results)) {
      const t = String((r && r.title) || '');
      const base = fold(t.replace(/\s*\([^)]*\)\s*$/, ''));
      const note = (t.match(/\(([^)]*)\)\s*$/) || [])[1] || '';
      if (base === want && (!note || /album|disque|record|ep\b|mixtape/i.test(note))) return t;
    }
    return null;
  }

  const api = {
    pickWikiArticle,
    ALBUM_TIERS, albumKey, albumTier, albumAchievements,
    parseSpotifyCsv,
    pickReleases,
    listenEntry, isListed, toggleListen,
    artistGroupName, artistGroupKey, mainArtist, songGroupKey, pickTrackAlbum,
    nameKey, sameAlbum, isAlbumSaved, albumEntry, toggleSavedAlbum,
    followMatches, isArtistFollowed, toggleFollowArtist, refreshFollowed,
    localDay, planMixes, cleanFeedback, isMixRated, rateMix, feedbackAvoid,
    isExplicitText, isTrackExplicit,
    isArtistBlocked, isSongBlocked, isTrackBlocked, toggleBlockedArtist, toggleBlockedSong,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MurielLibrary = api;
})(typeof window !== 'undefined' ? window : globalThis);
