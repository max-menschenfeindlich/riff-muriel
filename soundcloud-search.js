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

// Dig: a search naming a SoundCloud account ("SpaceGhostPurrpArchive bloody mary") lists that account's
// uploads first. SoundCloud's track search barely looks at who uploaded a song, so archive and re-upload
// accounts showed only a handful of their songs. The other words of the query filter the uploads by title.
const squash = (x) => String(x || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
async function accountUploads(query, get) {
  const q = squash(query);
  const users = await get(`/search/users?q=${encodeURIComponent(query)}&limit=5`);
  const user = ((users && users.collection) || []).find((u) => [u.username, u.permalink].some((n) => squash(n).length >= 4 && q.includes(squash(n))));
  if (!user) return [];
  const name = [user.username, user.permalink].map(squash);
  const words = String(query).split(/\s+/).map(squash).filter((w) => w && !name.some((n) => n.includes(w)));
  // shortcut: first 200 uploads only, follow next_href if bigger archives need it
  const page = await get(`/users/${user.id}/tracks?limit=200&linked_partitioning=1`);
  return ((page && page.collection) || []).filter((t) => t && t.kind === 'track' && words.every((w) => squash(t.title).includes(w)));
}

// Dig: a SoundCloud account's page (soundcloud.com/<permalink>) for the artist page: the account and its uploads,
// unplayable ones included (they play from YouTube). opts as for searchSoundcloudApi.
async function soundcloudAccountApi(permalink, opts) {
  const get = apiGetter(opts);
  const user = await get(`/resolve?url=${encodeURIComponent(`https://soundcloud.com/${permalink}`)}`);
  if (!user || user.kind !== 'user') throw new Error('not a SoundCloud account');
  // shortcut: first 200 uploads only, follow next_href if bigger archives need it
  const page = await get(`/users/${user.id}/tracks?limit=200&linked_partitioning=1`);
  const tracks = ((page && page.collection) || []).filter((t) => t && t.kind === 'track').map((t) => ({ ...toEntry(t), playable: playable(t) }));
  return { user, tracks };
}

module.exports = { searchSoundcloudApi, soundcloudAccountApi, soundcloudSearchPlayable: playable };
