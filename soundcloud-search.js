'use strict';

// SoundCloud search straight from SoundCloud's own api-v2 (#17). Each `yt-dlp scsearch` run started a
// whole yt-dlp process (about 1.5 s of CPU, much more on Windows), and the home page matches dozens of
// songs that way; one HTTPS request does the same. Results have the shape yt-dlp's flat search printed,
// so the callers don't change, and songs that can never play here are left out:
// Go+ previews (30 seconds) and DRM-only songs (only encrypted streams).

function playable(t) {
  if (!t || t.policy === 'SNIP' || t.policy === 'BLOCK') return false;
  const list = (t.media && t.media.transcodings) || [];
  if (list.some((x) => x && x.snipped)) return false;
  return list.some((x) => x && !x.snipped && x.format && (x.format.protocol === 'progressive' || x.format.protocol === 'hls'));
}

function toEntry(t) {
  const art = t.artwork_url || (t.user && t.user.avatar_url) || '';
  return {
    id: String(t.id),
    title: t.title || '',
    uploader: (t.user && t.user.username) || '',
    duration: Math.round((t.full_duration || t.duration || 0) / 1000),
    thumbnails: art ? [{ url: art.replace('-large.', '-t500x500.') }] : [],
    webpage_url: t.permalink_url || '',
    url: t.permalink_url || '',
    playable: true,
  };
}

// opts: { fetch(url) -> Response, clientId() -> Promise<string>, resetClientId(), keepUnplayable }
const apiGetter = (opts) => async (path) => {
  const ask = async () => opts.fetch(`https://api-v2.soundcloud.com${path}&client_id=${await opts.clientId()}`);
  let r = await ask();
  // the client_id rotates now and then: read it again once
  if (r && (r.status === 401 || r.status === 403) && opts.resetClientId) { opts.resetClientId(); r = await ask(); }
  if (!r || !r.ok) throw new Error(`SoundCloud search answered ${r ? r.status : 'nothing'}`);
  return r.json();
};

async function searchSoundcloudApi(query, limit, opts) {
  const get = apiGetter(opts);
  const isTrack = (t) => t && (t.kind === 'track' || t.kind === undefined);
  // ask for more than needed: a good share of the hits can be previews or DRM-only
  const [body, uploads] = await Promise.all([
    get(`/search/tracks?q=${encodeURIComponent(query)}&limit=${Math.min(50, Math.max(1, limit) * 3)}`),
    opts.keepUnplayable ? accountUploads(query, get).catch(() => []) : [],
  ]);
  if (!body || !Array.isArray(body.collection)) throw new Error('SoundCloud search: unexpected answer');
  // keepUnplayable (Dig): the search page lists them too, marked playable: false (they play from YouTube)
  const found = body.collection.filter((t) => isTrack(t) && (opts.keepUnplayable || playable(t)));
  const seen = new Set(uploads.map((t) => String(t.id)));
  const rest = found.filter((t) => !seen.has(String(t.id))).slice(0, Math.max(0, limit - uploads.length));
  return [...uploads, ...rest].map((t) => ({ ...toEntry(t), playable: playable(t) }));
}

// Every page of a SoundCloud list (next_href), up to `max` items: archive accounts have thousands of uploads
async function allPages(get, path, max = 5000) {
  const out = [];
  for (let next = path; next && out.length < max;) {
    const page = await get(next);
    out.push(...((page && page.collection) || []));
    const href = page && page.next_href;
    next = href && href.startsWith('https://api-v2.soundcloud.com/') ? href.slice('https://api-v2.soundcloud.com'.length) : '';
  }
  return out.slice(0, max);
}

// Dig: a search naming a SoundCloud account ("SpaceGhostPurrpArchive bloody mary") lists that account's
// uploads first. SoundCloud's track search barely looks at who uploaded a song, so archive and re-upload
// accounts showed only a handful of their songs. The other words of the query filter the uploads by title.
const squash = (x) => String(x || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
// the account a query names, and the query's other words
async function namedAccount(query, get) {
  const q = squash(query);
  const users = await get(`/search/users?q=${encodeURIComponent(query)}&limit=5`);
  const user = ((users && users.collection) || []).find((u) => [u.username, u.permalink].some((n) => squash(n).length >= 4 && q.includes(squash(n))));
  if (!user) return null;
  const name = [user.username, user.permalink].map(squash);
  return { user, words: String(query).split(/\s+/).map(squash).filter((w) => w && !name.some((n) => n.includes(w))) };
}
const titled = (words) => (x) => words.every((w) => squash(x.title).includes(w));

async function accountUploads(query, get) {
  const found = await namedAccount(query, get);
  if (!found) return [];
  const all = await allPages(get, `/users/${found.user.id}/tracks?limit=200&linked_partitioning=1`);
  return all.filter((t) => t && t.kind === 'track' && titled(found.words)(t));
}

// Dig: a SoundCloud account's page (soundcloud.com/<permalink>) for the artist page: the account and its uploads,
// unplayable ones included (they play from YouTube). opts as for searchSoundcloudApi.
async function soundcloudAccountApi(permalink, opts) {
  const get = apiGetter(opts);
  const user = await get(`/resolve?url=${encodeURIComponent(`https://soundcloud.com/${permalink}`)}`);
  if (!user || user.kind !== 'user') throw new Error('not a SoundCloud account');
  const all = await allPages(get, `/users/${user.id}/tracks?limit=200&linked_partitioning=1`);
  const tracks = all.filter((t) => t && t.kind === 'track').map((t) => ({ ...toEntry(t), playable: playable(t) }));
  return { user, tracks };
}

// Dig: SoundCloud albums, in the shape of the app's album cards. Opening one asks /api/album-tracks?source=sc.
const big = (u) => String(u || '').replace('-large.', '-t500x500.');
function toAlbum(p) {
  const user = p.user || {};
  return {
    id: String(p.id),
    title: p.title || '',
    artist: user.username || '',
    cover: big(p.artwork_url || (p.tracks && p.tracks[0] && p.tracks[0].artwork_url) || user.avatar_url),
    year: String(p.release_date || p.display_date || p.created_at || '').slice(0, 4),
    trackCount: p.track_count || 0,
    type: 'Album',
    source: 'sc',
  };
}

// a search's albums: the albums of an account the query names first (filtered by its other words), then SoundCloud's album search
async function soundcloudAlbumSearchApi(query, opts) {
  const get = apiGetter(opts);
  const [own, found] = await Promise.all([
    namedAccount(query, get).then((a) => (a ? Promise.all([
      allPages(get, `/users/${a.user.id}/albums?limit=200&linked_partitioning=1`),
      allPages(get, `/users/${a.user.id}/playlists_without_albums?limit=200&linked_partitioning=1`).catch(() => []),
    ]).then(([x, y]) => [...x, ...y].filter(titled(a.words))) : [])).catch(() => []),
    get(`/search/albums?q=${encodeURIComponent(query)}&limit=20`).then((b) => (b && b.collection) || []),
    // mixtapes and archive uploads are often plain sets, not marked "album"
    get(`/search/playlists?q=${encodeURIComponent(query)}&limit=20`).then((b) => (b && b.collection) || []).catch(() => []),
  ]).then(([a, b, c]) => [a, [...b, ...c]]);
  const seen = new Set();
  return [...own, ...found].filter((p) => p && p.id && !seen.has(p.id) && seen.add(p.id)).map(toAlbum);
}

async function soundcloudAccountAlbumsApi(permalink, opts) {
  const get = apiGetter(opts);
  const user = await get(`/resolve?url=${encodeURIComponent(`https://soundcloud.com/${permalink}`)}`);
  if (!user || user.kind !== 'user') throw new Error('not a SoundCloud account');
  return (await allPages(get, `/users/${user.id}/albums?limit=200&linked_partitioning=1`)).filter((p) => p && p.id).map(toAlbum);
}

// an album's songs: SoundCloud sends the first few whole and only the ids of the rest, fetched 50 at a time
async function soundcloudAlbumTracksApi(id, opts) {
  const get = apiGetter(opts);
  const p = await get(`/playlists/${id}?representation=full`);
  if (!p || !Array.isArray(p.tracks)) throw new Error('SoundCloud album not found');
  const byId = new Map(p.tracks.filter((t) => t && t.title).map((t) => [String(t.id), t]));
  const missing = p.tracks.map((t) => String(t && t.id)).filter((x) => x && !byId.has(x));
  for (let i = 0; i < missing.length; i += 50) {
    const got = await get(`/tracks?ids=${missing.slice(i, i + 50).join(',')}`);
    for (const t of (Array.isArray(got) ? got : [])) if (t && t.id) byId.set(String(t.id), t);
  }
  const tracks = p.tracks.map((t) => byId.get(String(t && t.id))).filter(Boolean).map((t) => ({ ...toEntry(t), playable: playable(t) }));
  return { album: toAlbum(p), tracks };
}

module.exports = { searchSoundcloudApi, soundcloudAccountApi, soundcloudAlbumSearchApi, soundcloudAccountAlbumsApi, soundcloudAlbumTracksApi, soundcloudSearchPlayable: playable };
