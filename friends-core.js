// Muriel+ friends, the part that decides: friend codes, what of a playlist is shared, and how a friend's version
// of a shared playlist goes into your list (the newest edit wins, the whole playlist at once). No network, no DOM:
// friends.js runs it in the app, test/friends-core.test.js in Node.
(function (root) {
  const CODE_CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  const newCode = (rand) => [...rand(8)].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
  const cleanCode = (c) => String(c || '').toUpperCase().replace(/O/g, '0').replace(/[^0-9A-Z]/g, '').slice(0, 8);
  const validCode = (c) => /^[2-9A-HJKMNP-Z]{8}$/.test(String(c || ''));
  const showCode = (c) => `${c.slice(0, 4)}-${c.slice(4)}`;

  // what of a playlist a friend gets; its local id, sort order and who it's shared with stay on each device
  const content = (pl) => ({
    name: String((pl && pl.name) || '').slice(0, 200),
    cover: typeof (pl && pl.cover) === 'string' ? pl.cover : '',
    description: typeof (pl && pl.description) === 'string' ? pl.description.slice(0, 2000) : '',
    tracks: Array.isArray(pl && pl.tracks) ? pl.tracks.filter((t) => t && typeof t === 'object') : [],
  });

  // a friend's version as it may come in (cover only as a picture or a web address, never script)
  function cleanIncoming(inc) {
    if (!inc || typeof inc !== 'object' || typeof inc.sid !== 'string' || !/^[0-9a-f]{8,32}$/.test(inc.sid)) return null;
    const t = Number(inc.t);
    if (!(t > 0)) return null;
    const c = content(inc);
    if (c.cover && !/^(data:image\/(jpeg|png|webp);base64,|https:\/\/)/.test(c.cover)) c.cover = '';
    if (c.cover.length > 600e3) c.cover = '';
    return { sid: inc.sid, t, ...c };
  }

  // puts `inc` (cleaned) from friend `from` into `list`. Returns { list, id } with the new list, or null when
  // the local copy is as new or newer. `newId` makes the local id of a playlist seen for the first time.
  function applyShared(list, inc, from, localT, newId) {
    if (!inc || (localT || 0) >= inc.t) return null;
    const { sid, t, ...c } = inc;
    const i = list.findIndex((p) => p && p.shared && p.shared.sid === sid);
    const base = i >= 0 ? list[i] : { id: newId(), shared: { sid, with: [] } };
    const next = { ...base, ...c, shared: { ...base.shared, with: [...new Set([...(base.shared.with || []), from])] } };
    if (!next.cover) delete next.cover;
    if (!next.description) delete next.description;
    const out = list.slice();
    if (i >= 0) out[i] = next; else out.push(next);
    return { list: out, id: next.id };
  }

  const api = { newCode, cleanCode, validCode, showCode, content, cleanIncoming, applyShared };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MurielFriendsCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
