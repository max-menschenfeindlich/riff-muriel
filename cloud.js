// Dig's account (Supabase): an online @username with a photo, friends you add from their profile, your
// playlists and followed artists on your profile, what friends are listening to, collaborative playlists that
// change live for everyone in them, and Sync through the server, so your devices stay the same even when they're
// never open at the same time. Plain fetch + one WebSocket (Supabase's REST and Realtime protocols), no SDK.
// The pure parts are in cloud-core.js. The server's tables are in supabase/schema.sql.
(() => {
  const C = window.DigCloudCore;
  if (!C || !window.localStorage || !window.fetch) return;
  const SUPABASE_URL = 'https://jzrxrgtkkqdvhlltekjk.supabase.co';
  // the publishable key: made to be in apps; what anyone can do with it is set by the tables' row level security
  const SUPABASE_KEY = 'sb_publishable_eHhpWMg1VjLWHUlRViv3EQ_p4kkDe8i';
  const I18n = window.MurielI18n || (() => { const f = (s, ...a) => String(s).replace(/\{(\d)\}/g, (_, i) => (a[i] != null ? a[i] : '')); return { T: (s) => s, Tf: f, Tm: f }; })();
  const { T, Tf } = I18n;
  const K = { session: 'dig_cloud_session', me: 'dig_cloud_me', sync: 'dig_cloud_sync', collab: 'dig_cloud_collab' };
  const PHOTO = 'muriel_profile_photo';
  const PL_KEY = 'devsize_playlists';
  const read = (k, fb = null) => { try { const v = localStorage.getItem(k); return v == null ? fb : JSON.parse(v); } catch (e) { return fb; } };
  let applying = false; // our own writes aren't local edits to send back
  const write = (k, v) => { applying = true; try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} finally { applying = false; } };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, kind) => { try { window.MurielCore.toast(m, kind || 'info'); } catch (e) {} };
  const core = () => window.MurielCore || {};
  const hash = (v) => { const s = JSON.stringify(v); let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16); };
  const device = (() => { let d = localStorage.getItem('dig_cloud_device'); if (!d) { d = Math.random().toString(36).slice(2, 12); try { localStorage.setItem('dig_cloud_device', d); } catch (e) {} } return d; })();

  let session = read(K.session);
  let me = read(K.me); // { id, username, display_name, avatar }
  const uid = () => (session && session.user_id) || '';
  const signedIn = () => !!(session && session.access_token && uid());

  // ---------- HTTP ----------
  async function http(path, { method = 'GET', body, auth = true, prefer } = {}) {
    if (auth) await fresh();
    const headers = { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' };
    if (auth && session) headers.Authorization = `Bearer ${session.access_token}`;
    if (prefer) headers.Prefer = prefer;
    const r = await fetch(SUPABASE_URL + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) {}
    if (!r.ok) {
      const err = new Error((data && (data.msg || data.message || data.error_description || data.error)) || `Server answered ${r.status}`);
      err.status = r.status; err.code = data && (data.code || data.error_code);
      throw err;
    }
    return data;
  }
  function setSession(d) {
    session = { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Date.now() + (Number(d.expires_in) || 3600) * 1000, user_id: (d.user && d.user.id) || uid() };
    write(K.session, session);
  }
  let refreshing = null;
  async function fresh() {
    if (!session) throw new Error(T('Not signed in'));
    if (Date.now() < session.expires_at - 60e3) return;
    if (!refreshing) {
      refreshing = http('/auth/v1/token?grant_type=refresh_token', { method: 'POST', auth: false, body: { refresh_token: session.refresh_token } })
        .then((d) => { setSession(d); if (rt) rt.reconnect(); })
        .catch((e) => { if (e.status === 400 || e.status === 401) signOutLocally(); throw e; })
        .finally(() => { refreshing = null; });
    }
    return refreshing;
  }

  // ---------- account ----------
  const friendlyError = (e) => {
    const m = String((e && e.message) || e);
    if (/already registered|already exists|duplicate/i.test(m)) return T('This username is taken (if it is yours, press Sign in)');
    if (/permission denied/i.test(m)) return T('The server refuses: run supabase/schema.sql again in Supabase (SQL Editor), then press Sign in');
    if (/invalid login|invalid credentials/i.test(m)) return T('Wrong username or password');
    if (/email not confirmed|confirm/i.test(m)) return T('The server asks for an email confirmation: turn off "Confirm email" in Supabase (see the setup steps)');
    if (/password/i.test(m) && /6|short|weak/i.test(m)) return T('The password needs at least 6 characters');
    if (/failed to fetch|network/i.test(m)) return T('No connection to the server');
    return m;
  };
  async function signUp(username, password, name) {
    const u = C.cleanUsername(username);
    if (!C.validUsername(u)) throw new Error(T('A username has 3 to 20 letters, numbers, _ or .'));
    const d = await http('/auth/v1/signup', { method: 'POST', auth: false, body: { email: C.emailFor(u), password, data: { username: u } } });
    if (!d || !d.access_token) throw new Error(T('The server asks for an email confirmation: turn off "Confirm email" in Supabase (see the setup steps)'));
    setSession(d);
    const photo = localStorage.getItem(PHOTO);
    const rows = await http('/rest/v1/profiles', { method: 'POST', prefer: 'return=representation', body: { id: uid(), username: u, display_name: (name || '').trim().slice(0, 40) || u, avatar: photo && photo.startsWith('data:image/') && photo.length < 120000 ? photo : null } });
    me = rows && rows[0]; write(K.me, me);
    afterSignIn();
  }
  async function signIn(username, password) {
    const d = await http('/auth/v1/token?grant_type=password', { method: 'POST', auth: false, body: { email: C.emailFor(username), password } });
    setSession(d);
    let rows = await http(`/rest/v1/profiles?id=eq.${uid()}&select=*`);
    // an account whose profile couldn't be written when it was created (the server refused it then): made now
    if (!rows || !rows[0]) {
      const u = C.cleanUsername(username);
      rows = await http('/rest/v1/profiles', { method: 'POST', prefer: 'return=representation', body: { id: uid(), username: u, display_name: u } });
    }
    me = rows && rows[0]; write(K.me, me);
    afterSignIn();
  }
  function signOutLocally() {
    session = null; me = null;
    try { localStorage.removeItem(K.session); localStorage.removeItem(K.me); } catch (e) {}
    if (rt) { rt.close(); rt = null; }
    render();
  }
  async function signOut() {
    try { await http('/auth/v1/logout', { method: 'POST' }); } catch (e) {}
    signOutLocally();
  }
  function afterSignIn() {
    render();
    startRealtime();
    syncSoon(500);
    publishSoon(1000);
    pullShared();
  }

  // ---------- Sync through the server (sync.js's snapshot, merged the same way) ----------
  let syncState = read(K.sync, {}); // { pushed: hash, seen: updated_at }
  let syncBusy = false, syncTimer = 0;
  async function syncNow() {
    const S = window.MurielSync;
    if (!signedIn() || !S || !S.snapshot || syncBusy) return;
    syncBusy = true;
    try {
      const rows = await http(`/rest/v1/user_data?user_id=eq.${uid()}&select=snapshot,updated_at,updated_by`);
      const row = rows && rows[0];
      if (row && row.snapshot && row.updated_by !== device && row.updated_at !== syncState.seen) {
        applying = true;
        try { S.applyRemote(row.snapshot); } finally { applying = false; }
        syncState.seen = row.updated_at;
      }
      const snap = S.snapshot();
      delete snap.members; // the devices linked without an account stay theirs
      const h = hash(snap);
      if (h !== syncState.pushed) {
        const out = await http('/rest/v1/user_data', { method: 'POST', prefer: 'resolution=merge-duplicates,return=representation', body: { user_id: uid(), snapshot: snap, updated_at: new Date().toISOString(), updated_by: device } });
        syncState.pushed = h;
        if (out && out[0]) syncState.seen = out[0].updated_at;
      }
      syncState.at = Date.now();
      write(K.sync, syncState);
    } catch (e) {
      console.warn('[dig cloud] sync', e);
    } finally {
      syncBusy = false;
    }
  }
  const syncSoon = (ms = 4000) => { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, ms); };
  setInterval(() => { if (!document.hidden) syncNow(); }, 60e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { syncSoon(300); pullShared(); } });

  // ---------- your public profile: playlists, followed artists, now playing ----------
  let publishTimer = 0, lastPublished = '';
  async function publishProfile() {
    if (!signedIn()) return;
    const body = {
      public_playlists: localStorage.getItem('dig_profile_playlists') === '0' ? [] : C.publicPlaylists(read(PL_KEY, [])),
      followed_artists: (read('muriel_followed_artists', []) || []).slice(0, 200).map((a) => ({ name: a.name, id: a.id || '', avatar: /^https?:/.test(a.avatar || '') ? a.avatar : '' })),
    };
    const h = hash(body);
    if (h === lastPublished) return;
    try {
      await http(`/rest/v1/profiles?id=eq.${uid()}`, { method: 'PATCH', body: { ...body, updated_at: new Date().toISOString() } });
      lastPublished = h;
    } catch (e) { console.warn('[dig cloud] profile', e); }
  }
  const publishSoon = (ms = 5000) => { clearTimeout(publishTimer); publishTimer = setTimeout(publishProfile, ms); };
  let lastNp = '';
  setInterval(async () => {
    if (!signedIn() || document.hidden) return;
    const st = core().state || {};
    const t = st.currentTrack;
    const playing = !!(core().audio && !core().audio.paused);
    const np = t && playing ? { title: t.title, artist: t.artist, thumbnail: /^https?:/.test(t.thumbnail || '') ? t.thumbnail : '', id: t.id, url: t.url, platform: t.platform, at: Date.now() } : null;
    const key = np ? `${np.platform}:${np.id}` : '';
    if (key === lastNp) return;
    lastNp = key;
    try { await http(`/rest/v1/profiles?id=eq.${uid()}`, { method: 'PATCH', body: { now_playing: np } }); } catch (e) {}
  }, 15e3);

  // local edits: sync, the profile, collaborative playlists
  const WATCH = new Set([PL_KEY, 'devsize_favorites', 'devsize_history', 'muriel_saved_albums', 'muriel_followed_artists', 'dig_listenlist']);
  const rawSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    const r = rawSet.call(this, key, value);
    if (!applying && this === window.localStorage && WATCH.has(key) && signedIn()) {
      syncSoon();
      if (key === PL_KEY || key === 'muriel_followed_artists') publishSoon();
      if (key === PL_KEY) pushCollabSoon();
    }
    return r;
  };

  // ---------- friends ----------
  const PROFILE_COLS = 'id,username,display_name,avatar,now_playing,updated_at';
  async function searchPeople(q) {
    const s = String(q || '').trim().replace(/[%*,()]/g, '');
    if (s.length < 2) return [];
    const rows = await http(`/rest/v1/profiles?or=(username.ilike.*${encodeURIComponent(s)}*,display_name.ilike.*${encodeURIComponent(s)}*)&select=${PROFILE_COLS}&limit=20`);
    return (rows || []).filter((p) => p.id !== uid());
  }
  async function followingIds(of = uid()) { return ((await http(`/rest/v1/follows?follower=eq.${of}&select=followee`)) || []).map((r) => r.followee); }
  async function followerIds(of = uid()) { return ((await http(`/rest/v1/follows?followee=eq.${of}&select=follower`)) || []).map((r) => r.follower); }
  async function profilesById(ids, cols = PROFILE_COLS) {
    if (!ids.length) return [];
    return (await http(`/rest/v1/profiles?id=in.(${ids.join(',')})&select=${cols}`)) || [];
  }
  async function follow(id) { await http('/rest/v1/follows', { method: 'POST', prefer: 'resolution=ignore-duplicates', body: { follower: uid(), followee: id } }); }
  async function unfollow(id) { await http(`/rest/v1/follows?follower=eq.${uid()}&followee=eq.${id}`, { method: 'DELETE' }); }

  // ---------- collaborative playlists (live) ----------
  let collab = read(K.collab, {}); // { localPlaylistId: { cloudId, h, at } }
  const saveCollab = () => write(K.collab, collab);
  const playlistData = (pl) => ({ name: String(pl.name || 'Playlist').slice(0, 100), cover: /^https?:/.test(pl.cover || '') ? pl.cover : '', tracks: (pl.tracks || []).filter((t) => t && t.id).slice(0, 3000).map(C.slimTrack) });
  async function shareCollab(plId, memberIds) {
    const pl = (read(PL_KEY, []) || []).find((p) => p.id === plId);
    if (!pl) return;
    const cloudId = (collab[plId] && collab[plId].cloudId) || `${uid().slice(0, 8)}-${String(plId).replace(/[^\w-]/g, '').slice(0, 60)}`;
    const data = playlistData(pl);
    const rows = await http('/rest/v1/shared_playlists', { method: 'POST', prefer: 'resolution=merge-duplicates,return=representation', body: { id: cloudId, owner: uid(), members: memberIds, data, updated_at: new Date().toISOString(), updated_by: uid() } });
    collab[plId] = { cloudId, h: hash(data), at: rows && rows[0] ? rows[0].updated_at : '' };
    saveCollab();
  }
  let collabTimer = 0;
  const pushCollabSoon = () => { clearTimeout(collabTimer); collabTimer = setTimeout(pushCollab, 700); };
  async function pushCollab() {
    if (!signedIn()) return;
    for (const pl of read(PL_KEY, []) || []) {
      const c = collab[pl.id];
      if (!c) continue;
      const data = playlistData(pl);
      const h = hash(data);
      if (h === c.h) continue;
      c.h = h;
      try {
        const rows = await http(`/rest/v1/shared_playlists?id=eq.${encodeURIComponent(c.cloudId)}`, { method: 'PATCH', prefer: 'return=representation', body: { data, updated_at: new Date().toISOString(), updated_by: uid() } });
        if (rows && rows[0]) c.at = rows[0].updated_at;
      } catch (e) { console.warn('[dig cloud] collab push', e); }
    }
    saveCollab();
  }
  // a shared playlist from the server: added here if it's new, replaced if someone else changed it later
  function receiveShared(row) {
    if (!row || !row.id || !row.data) return;
    const list = read(PL_KEY, []) || [];
    let localId = Object.keys(collab).find((k) => collab[k].cloudId === row.id);
    if (row.updated_by === uid() && localId) return;
    if (localId && collab[localId].at && row.updated_at <= collab[localId].at) return;
    const tracks = Array.isArray(row.data.tracks) ? row.data.tracks : [];
    let pl = localId && list.find((p) => p.id === localId);
    if (!pl) {
      localId = row.id;
      pl = list.find((p) => p.id === localId);
      if (!pl) { pl = { id: localId, name: row.data.name, tracks: [], createdAt: Date.now() }; list.unshift(pl); }
    }
    pl.name = row.data.name || pl.name;
    pl.tracks = tracks;
    if (row.data.cover) pl.cover = row.data.cover;
    pl.collaborative = true;
    collab[localId] = { cloudId: row.id, h: hash(playlistData(pl)), at: row.updated_at };
    saveCollab();
    write(PL_KEY, list);
    try { core().reloadFromStorage([PL_KEY]); } catch (e) {}
  }
  async function pullShared() {
    if (!signedIn()) return;
    try { ((await http('/rest/v1/shared_playlists?select=*')) || []).forEach(receiveShared); } catch (e) {}
  }

  // ---------- Realtime (Phoenix channels over one WebSocket) ----------
  let rt = null;
  function startRealtime() {
    if (!signedIn() || rt || !window.WebSocket) return;
    let ws = null, beat = 0, ref = 0, closed = false, retry = 0;
    const send = (m) => { try { ws.send(JSON.stringify({ ...m, ref: String(++ref) })); } catch (e) {} };
    const open = () => {
      ws = new WebSocket(`${SUPABASE_URL.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(SUPABASE_KEY)}&vsn=1.0.0`);
      ws.onopen = () => {
        retry = 0;
        send({ topic: 'realtime:dig', event: 'phx_join', payload: { config: { postgres_changes: [{ event: '*', schema: 'public', table: 'shared_playlists' }, { event: 'UPDATE', schema: 'public', table: 'profiles' }] }, access_token: session && session.access_token } });
        clearInterval(beat);
        beat = setInterval(() => send({ topic: 'phoenix', event: 'heartbeat', payload: {} }), 25e3);
      };
      ws.onmessage = (e) => {
        let m;
        try { m = JSON.parse(e.data); } catch (err) { return; }
        if (m.event !== 'postgres_changes' || !m.payload || !m.payload.data) return;
        const d = m.payload.data;
        if (d.table === 'shared_playlists' && d.record && d.type !== 'DELETE') receiveShared(d.record);
        if (d.table === 'profiles' && d.record && d.record.id !== uid()) onFriendUpdate(d.record);
      };
      ws.onclose = () => { clearInterval(beat); if (!closed) setTimeout(open, Math.min(30e3, 1000 * 2 ** retry++)); };
      ws.onerror = () => { try { ws.close(); } catch (e) {} };
    };
    open();
    rt = {
      close() { closed = true; clearInterval(beat); try { ws.close(); } catch (e) {} },
      reconnect() { try { ws.close(); } catch (e) {} },
    };
  }

  // ---------- the profile page ----------
  let view = { kind: 'me', id: '' }; // or { kind: 'other', id }
  let friendsCache = null;
  const avatarHtml = (p, cls = 'dig-avatar') => (p && p.avatar ? `<img class="${cls}" src="${esc(p.avatar)}" alt="">` : `<span class="${cls} dig-avatar-blank">${esc(((p && (p.display_name || p.username)) || '?').slice(0, 1).toUpperCase())}</span>`);
  const npHtml = (np) => (np && Date.now() - (np.at || 0) < 15 * 60e3 ? `<button type="button" class="dig-np" data-np='${esc(JSON.stringify(np))}'><span class="dig-np-dot"></span>${esc(Tf('Listening to {0}', `${np.title || ''} – ${np.artist || ''}`))}</button>` : '');
  function body() { return document.getElementById('profile-body'); }

  function render() {
    const b = body();
    if (!b) return;
    if (!signedIn()) return renderSignedOut(b);
    if (view.kind === 'other' && view.id) return renderOther(b, view.id);
    return renderMe(b);
  }
  function renderSignedOut(b) {
    b.innerHTML = `<div class="dig-card">
      <h3>${esc(T('Your Dig account'))}</h3>
      <p class="dig-muted">${esc(T('A @username and a photo, friends you add from their profile, collaborative playlists that change live, and your library the same on all your devices (phone and computer), even when they are not open at the same time.'))}</p>
      <form class="dig-auth" autocomplete="on">
        <input class="pill-text-input" name="username" placeholder="${esc(T('Username'))}" autocomplete="username" autocapitalize="none" spellcheck="false" required>
        <input class="pill-text-input" name="password" type="password" placeholder="${esc(T('Password (6 characters or more)'))}" autocomplete="current-password" required minlength="6">
        <input class="pill-text-input" name="name" placeholder="${esc(T('Name shown to friends (new account)'))}" autocomplete="nickname">
        <div class="dig-row"><button type="submit" class="btn-pill-primary" data-act="signin">${esc(T('Sign in'))}</button><button type="submit" class="btn-outline-pill" data-act="signup">${esc(T('Create account'))}</button></div>
        <p class="dig-error" role="alert"></p>
      </form>
    </div>`;
  }
  async function renderMe(b) {
    const p = me || {};
    b.innerHTML = `<div class="dig-profile-head">
        <button type="button" class="dig-avatar-btn" data-act="photo" title="${esc(T('Change photo'))}">${avatarHtml(p, 'dig-avatar dig-avatar-big')}</button>
        <div class="dig-head-text"><h2>${esc(p.display_name || p.username || '')}</h2><span class="dig-muted">@${esc(p.username || '')}</span>
          <span class="dig-muted dig-counts"></span></div>
      </div>
      <div class="dig-row dig-wrap">
        <button type="button" class="btn-outline-pill" data-act="rename">${esc(T('Edit name'))}</button>
        <button type="button" class="btn-outline-pill" data-act="share-me">${esc(T('Share my profile'))}</button>
        <button type="button" class="btn-outline-pill" data-act="sync">${esc(T('Sync now'))}</button>
        <button type="button" class="btn-outline-pill" data-act="export">${esc(T('Export my listening history'))}</button>
        <button type="button" class="btn-outline-pill" data-act="signout">${esc(T('Sign out'))}</button>
      </div>
      <p class="dig-muted dig-sync-line">${esc(syncState.at ? Tf('Synced {0}', new Date(syncState.at).toLocaleTimeString()) : T('Syncing…'))}</p>
      <div class="dig-section"><h3>${esc(T('Add friends'))}</h3>
        <input class="pill-text-input dig-search" type="search" placeholder="${esc(T('Search a @username or a name'))}" autocapitalize="none" spellcheck="false">
        <div class="dig-people dig-search-results"></div></div>
      <div class="dig-section"><h3>${esc(T('Friends'))}</h3><div class="dig-people dig-friends"><p class="dig-muted">${esc(T('Loading…'))}</p></div></div>
      <div class="dig-section"><h3>${esc(T('On your profile'))}</h3>
        <label class="dig-check"><input type="checkbox" data-act="show-playlists" ${localStorage.getItem('dig_profile_playlists') === '0' ? '' : 'checked'}> ${esc(T('Show my playlists'))}</label>
        <p class="dig-muted">${esc(Tf('{0} playlists, {1} followed artists', C.publicPlaylists(read(PL_KEY, [])).length, (read('muriel_followed_artists', []) || []).length))}</p></div>`;
    try {
      const [ing, ers] = await Promise.all([followingIds(), followerIds()]);
      const people = await profilesById(ing);
      friendsCache = { ing: new Set(ing), ers: new Set(ers) };
      const counts = b.querySelector('.dig-counts');
      if (counts) counts.textContent = Tf('{0} following · {1} followers', ing.length, ers.length);
      const box = b.querySelector('.dig-friends');
      if (box) box.innerHTML = people.length ? people.map((x) => personRow(x)).join('') : `<p class="dig-muted">${esc(T('Search a username above and press Add.'))}</p>`;
    } catch (e) {
      const box = b.querySelector('.dig-friends');
      if (box) box.innerHTML = `<p class="dig-error">${esc(friendlyError(e))}</p>`;
    }
  }
  function personRow(p) {
    const following = friendsCache && friendsCache.ing.has(p.id);
    const mutual = following && friendsCache.ers.has(p.id);
    return `<div class="dig-person" data-id="${esc(p.id)}">
      <button type="button" class="dig-person-open" data-act="open" data-id="${esc(p.id)}">${avatarHtml(p)}<span class="dig-person-text"><b>${esc(p.display_name || p.username)}</b><span class="dig-muted">@${esc(p.username)}${mutual ? ` · ${esc(T('Friends'))}` : ''}</span></span></button>
      ${npHtml(p.now_playing)}
      <button type="button" class="${following ? 'btn-outline-pill' : 'btn-pill-primary'} dig-follow" data-act="${following ? 'unfollow' : 'follow'}" data-id="${esc(p.id)}">${esc(following ? T('Added') : T('Add'))}</button>
    </div>`;
  }
  async function renderOther(b, id) {
    b.innerHTML = `<p class="dig-muted">${esc(T('Loading…'))}</p>`;
    try {
      const [rows, ing, ers, mine] = await Promise.all([http(`/rest/v1/profiles?id=eq.${id}&select=*`), followingIds(id), followerIds(id), followingIds()]);
      const p = rows && rows[0];
      if (!p) { b.innerHTML = `<p class="dig-error">${esc(T('This profile no longer exists'))}</p>`; return; }
      const following = mine.includes(id);
      const pls = Array.isArray(p.public_playlists) ? p.public_playlists : [];
      const arts = Array.isArray(p.followed_artists) ? p.followed_artists : [];
      b.innerHTML = `<button type="button" class="btn-outline-pill" data-act="back">← ${esc(T('My profile'))}</button>
        <div class="dig-profile-head">${avatarHtml(p, 'dig-avatar dig-avatar-big')}
          <div class="dig-head-text"><h2>${esc(p.display_name || p.username)}</h2><span class="dig-muted">@${esc(p.username)}</span>
          <span class="dig-muted">${esc(Tf('{0} following · {1} followers', ing.length, ers.length))}</span></div></div>
        <div class="dig-row"><button type="button" class="${following ? 'btn-outline-pill' : 'btn-pill-primary'}" data-act="${following ? 'unfollow' : 'follow'}" data-id="${esc(id)}">${esc(following ? T('Added') : T('Add'))}</button></div>
        ${npHtml(p.now_playing)}
        <div class="dig-section"><h3>${esc(T('Playlists'))}</h3>${pls.length ? pls.map((pl, i) => `<button type="button" class="library-row" data-act="their-pl" data-i="${i}"><span class="library-cover dig-pl-cover">${pl.cover || (pl.tracks[0] && pl.tracks[0].thumbnail) ? `<img src="${esc(pl.cover || pl.tracks[0].thumbnail)}" alt="">` : ''}</span><span class="library-text"><b>${esc(pl.name)}</b><span>${esc(Tf('{0} songs', pl.tracks.length))}</span></span></button>`).join('') : `<p class="dig-muted">${esc(T('No public playlists'))}</p>`}</div>
        <div class="dig-section"><h3>${esc(T('Followed artists'))}</h3><div class="dig-row dig-wrap">${arts.length ? arts.map((a) => `<button type="button" class="preset-chip" data-act="artist" data-name="${esc(a.name)}">${esc(a.name)}</button>`).join('') : `<p class="dig-muted">${esc(T('None yet'))}</p>`}</div></div>`;
      b._their = p;
    } catch (e) {
      b.innerHTML = `<p class="dig-error">${esc(friendlyError(e))}</p>`;
    }
  }
  function onFriendUpdate(p) {
    // a friend's "listening to" changed: the rows on the page follow
    document.querySelectorAll(`#profile-body .dig-person[data-id="${CSS.escape(p.id)}"] .dig-np`).forEach((n) => n.remove());
    const row = document.querySelector(`#profile-body .dig-person[data-id="${CSS.escape(p.id)}"] .dig-person-open`);
    if (row && p.now_playing) row.insertAdjacentHTML('afterend', npHtml(p.now_playing));
  }

  // a square jpeg of at most 256 px, small enough to live in the profile row
  function pickPhoto() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file'; input.accept = 'image/*';
      input.addEventListener('change', () => {
        const f = input.files && input.files[0];
        if (!f) return resolve(null);
        const img = new Image();
        img.onload = () => {
          const s = Math.min(img.width, img.height), c = document.createElement('canvas');
          c.width = c.height = 256;
          c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 256, 256);
          URL.revokeObjectURL(img.src);
          resolve(c.toDataURL('image/jpeg', 0.82));
        };
        img.onerror = () => resolve(null);
        img.src = URL.createObjectURL(f);
      });
      input.click();
    });
  }
  async function exportListening() {
    const E = window.MurielEncore;
    const db = E && E.own ? E.own() : read('muriel_encore');
    const list = C.spotifyHistory(db);
    if (!list.length) { toast(T('No listening history yet'), 'info'); return; }
    const api = window.electronAPI;
    const content = JSON.stringify(list, null, 1);
    const name = `Streaming_History_Audio_dig_${new Date().getFullYear()}.json`;
    if (api && api.saveTextFile) { const r = await api.saveTextFile({ defaultName: name, content }); if (r && r.success) toast(Tf('{0} plays exported', list.length), 'success'); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type: 'application/json' })); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---------- page events ----------
  let searchTimer = 0;
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest && e.target.closest('#profile-body .dig-auth');
    if (!f) return;
    e.preventDefault();
    const act = (e.submitter && e.submitter.dataset.act) || 'signin';
    const err = f.querySelector('.dig-error');
    err.textContent = '';
    f.querySelectorAll('button').forEach((x) => { x.disabled = true; });
    try {
      if (act === 'signup') await signUp(f.username.value, f.password.value, f.name.value);
      else await signIn(f.username.value, f.password.value);
      toast(T('Signed in'), 'success');
    } catch (x) {
      err.textContent = friendlyError(x);
      f.querySelectorAll('button').forEach((y) => { y.disabled = false; });
    }
  });
  document.addEventListener('input', (e) => {
    const s = e.target.closest && e.target.closest('#profile-body .dig-search');
    if (!s) return;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      const box = document.querySelector('#profile-body .dig-search-results');
      if (!box) return;
      try {
        const people = await searchPeople(s.value);
        if (!friendsCache) friendsCache = { ing: new Set(await followingIds()), ers: new Set() };
        box.innerHTML = people.map(personRow).join('') || (s.value.trim().length >= 2 ? `<p class="dig-muted">${esc(T('Nobody with that name'))}</p>` : '');
      } catch (x) { box.innerHTML = `<p class="dig-error">${esc(friendlyError(x))}</p>`; }
    }, 300);
  });
  document.addEventListener('change', (e) => {
    const c = e.target.closest && e.target.closest('#profile-body [data-act="show-playlists"]');
    if (!c) return;
    try { localStorage.setItem('dig_profile_playlists', c.checked ? '1' : '0'); } catch (x) {}
    publishProfile();
  });
  document.addEventListener('click', async (e) => {
    const t = e.target.closest && e.target.closest('#profile-body [data-act], #profile-body .dig-np');
    if (!t) return;
    if (t.classList.contains('dig-np')) {
      try { const np = JSON.parse(t.dataset.np); if (np && np.id) core().playTrack(np); } catch (x) {}
      return;
    }
    const act = t.dataset.act;
    try {
      if (act === 'photo') {
        const photo = await pickPhoto();
        if (!photo) return;
        await http(`/rest/v1/profiles?id=eq.${uid()}`, { method: 'PATCH', body: { avatar: photo } });
        me = { ...me, avatar: photo }; write(K.me, me);
        try { localStorage.setItem(PHOTO, photo); window.dispatchEvent(new Event('muriel:profile-photo')); } catch (x) {}
        render();
      } else if (act === 'rename') {
        const name = window.prompt(T('Name shown to friends'), (me && me.display_name) || '');
        if (name == null) return;
        await http(`/rest/v1/profiles?id=eq.${uid()}`, { method: 'PATCH', body: { display_name: name.trim().slice(0, 40) || me.username } });
        me = { ...me, display_name: name.trim().slice(0, 40) || me.username }; write(K.me, me);
        render();
      } else if (act === 'share-me') {
        const text = Tf('Add me on Dig: @{0}', me.username);
        const api = window.electronAPI;
        if (api && api.shareText) await api.shareText('Dig', text);
        else { await navigator.clipboard.writeText(text); toast(T('Copied'), 'success'); }
      } else if (act === 'sync') { await syncNow(); await pullShared(); toast(T('Synced'), 'success'); render(); }
      else if (act === 'export') await exportListening();
      else if (act === 'signout') await signOut();
      else if (act === 'follow' || act === 'unfollow') {
        t.disabled = true;
        if (act === 'follow') await follow(t.dataset.id); else await unfollow(t.dataset.id);
        if (friendsCache) friendsCache.ing[act === 'follow' ? 'add' : 'delete'](t.dataset.id);
        toast(act === 'follow' ? T('Added') : T('Removed'), 'success');
        render();
      } else if (act === 'open') { view = { kind: 'other', id: t.dataset.id }; render(); }
      else if (act === 'back') { view = { kind: 'me', id: '' }; render(); }
      else if (act === 'their-pl') {
        const p = body()._their;
        const pl = p && p.public_playlists[Number(t.dataset.i)];
        if (pl && core().openAlbum) core().openAlbum({ id: `friend-${p.id}-${pl.id}`, title: pl.name, type: 'Daily Mix', artist: p.display_name || p.username, trackCount: pl.tracks.length, tracks: [...pl.tracks], cover: pl.cover || (pl.tracks[0] && pl.tracks[0].thumbnail) || '' });
      } else if (act === 'artist') { if (core().openArtistProfile) core().openArtistProfile(t.dataset.name); }
    } catch (x) {
      toast(friendlyError(x), 'error');
      t.disabled = false;
    }
  });

  // ---------- "Collaborate" on a playlist: pick friends, then it changes live for all of you ----------
  async function openCollabPicker(plId) {
    if (!signedIn()) { toast(T('Sign in to your Dig account first (Library → Profile)'), 'info'); return; }
    let people = [];
    try { people = await profilesById(await followingIds()); } catch (e) { toast(friendlyError(e), 'error'); return; }
    if (!people.length) { toast(T('Add friends on your profile first'), 'info'); return; }
    let current = [];
    try { const c = collab[plId]; if (c) { const rows = await http(`/rest/v1/shared_playlists?id=eq.${encodeURIComponent(c.cloudId)}&select=members`); current = (rows && rows[0] && rows[0].members) || []; } } catch (e) {}
    const wrap = document.createElement('div');
    wrap.className = 'modal-overlay listen-date-overlay';
    wrap.innerHTML = `<div class="modal-card listen-date-card" role="dialog" aria-modal="true" aria-labelledby="dig-collab-title">
      <h3 id="dig-collab-title">${esc(T('Collaborative playlist'))}</h3>
      <p class="dig-muted">${esc(T('The friends you tick can change this playlist, and everyone sees the changes live.'))}</p>
      ${people.map((p) => `<label class="dig-check">${avatarHtml(p)}<input type="checkbox" value="${esc(p.id)}" ${current.includes(p.id) ? 'checked' : ''}> ${esc(p.display_name || p.username)} <span class="dig-muted">@${esc(p.username)}</span></label>`).join('')}
      <div class="listen-date-actions"><button type="button" class="btn-outline-pill" data-x="cancel">${esc(T('Cancel'))}</button><button type="button" class="btn-pill-primary" data-x="save">${esc(T('Save'))}</button></div></div>`;
    document.body.appendChild(wrap);
    wrap.addEventListener('click', async (e) => {
      if (e.target === wrap || e.target.closest('[data-x="cancel"]')) { wrap.remove(); return; }
      if (!e.target.closest('[data-x="save"]')) return;
      const ids = [...wrap.querySelectorAll('input:checked')].map((i) => i.value);
      try { await shareCollab(plId, ids); toast(ids.length ? T('Shared: changes are live for everyone in it') : T('Only you now'), 'success'); } catch (x) { toast(friendlyError(x), 'error'); }
      wrap.remove();
    });
  }

  window.DigCloud = { render, signedIn, me: () => me, syncNow, openCollabPicker, exportListening, isCollab: (id) => !!collab[id], showMe: () => { view = { kind: 'me', id: '' }; render(); } };
  if (signedIn()) setTimeout(() => { startRealtime(); syncNow(); pullShared(); publishSoon(3000); }, 4000);
})();
