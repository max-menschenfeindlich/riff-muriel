// Muriel+ friends: add a friend with their code (Settings → Friends), see what they're listening to (also on the
// home screen while they're online) and play the same song; share a playlist with a friend (the "person +"
// button on a playlist) and both of you can change it. Like Sync there is no server and no account: friends'
// apps talk directly (WebRTC, through the same public PeerJS introducer), and only while both are open. A
// shared playlist that changed while the other was away is sent when they next meet; the newest edit wins.
// The pure part (codes, merging a friend's playlist) is friends-core.js.
(() => {
  const Core = window.MurielFriendsCore;
  const Sync = window.MurielSyncCore;
  if (!Core || !Sync || !window.localStorage) return;
  const I18n = window.MurielI18n || (() => { const f = (s, ...a) => String(s).replace(/\{(\d)\}/g, (_, i) => (a[i] != null ? a[i] : '')); return { T: (s) => s, Tf: f, Tm: f, Th: f }; })();

  const K = { me: 'muriel_friends_me', friends: 'muriel_friends', shared: 'muriel_friends_shared', name: 'muriel_friends_name' };
  const PL_KEY = 'devsize_playlists';
  const PHOTO = 'muriel_profile_photo';
  const read = (k, fb = null) => { try { const v = localStorage.getItem(k); return v == null ? fb : JSON.parse(v); } catch (e) { return fb; } };
  let applying = false; // our own writes of the playlists aren't local edits
  const write = (k, v) => { applying = true; try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } finally { applying = false; } };
  const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, kind) => { try { window.MurielCore.toast(m, kind || 'info'); } catch (e) {} };

  // this profile's friend code: other people add you with it
  let me = read(K.me);
  if (!me || !Core.validCode(me.code)) { me = { code: Core.newCode((n) => crypto.getRandomValues(new Uint8Array(n))) }; write(K.me, me); }
  let friends = read(K.friends, {}); // { code: { name, key, photo?, t } }
  let shared = read(K.shared, {}); // { sid: { t, fp, with: [codes] } | { gone: t } }
  const saveFriends = () => write(K.friends, friends);
  const saveShared = () => write(K.shared, shared);
  const myName = () => {
    const own = (localStorage.getItem(K.name) || '').trim();
    if (own) return own.slice(0, 32);
    const P = window.MurielProfiles;
    const n = P && P.current().name;
    return n && n !== 'Me' ? n : I18n.T('A friend');
  };
  const myPhoto = () => { const v = localStorage.getItem(PHOTO); return v && v.startsWith('data:image/') ? v : ''; };

  // ---------- playlists ----------
  const playlists = () => { const v = read(PL_KEY, []); return Array.isArray(v) ? v : []; };
  const fp = (pl) => Sync.fingerprint(Core.content(pl));
  const outgoing = (pl) => ({ sid: pl.shared.sid, t: shared[pl.shared.sid].t, ...Core.content(pl) });

  // notices edits to shared playlists (made here, or arriving from a linked device through Sync)
  function scan() {
    const list = playlists();
    const now = Date.now();
    const present = new Set();
    let dirty = false;
    for (const pl of list) {
      const sid = pl && pl.shared && pl.shared.sid;
      if (!sid) continue;
      present.add(sid);
      const e = shared[sid];
      const f = fp(pl);
      // first seen here (Sync brought it from a linked device): dated long ago, so it never overrides a real edit
      if (!e || e.gone) { shared[sid] = { t: 1, fp: f, with: pl.shared.with || [] }; dirty = true; continue; }
      e.with = pl.shared.with || [];
      if (e.fp !== f) { e.t = now; e.fp = f; dirty = true; for (const c of e.with) send(c, { t: 'pl', pl: outgoing(pl) }); }
    }
    // a shared playlist deleted here: say so, and don't take it back the next time a friend sends it
    for (const [sid, e] of Object.entries(shared)) {
      if (present.has(sid) || e.gone) continue;
      for (const c of e.with || []) send(c, { t: 'leave', sid });
      shared[sid] = { gone: now };
      dirty = true;
    }
    if (dirty) saveShared();
  }
  let scanTimer = null;
  const rawSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    const r = rawSet.call(this, key, value);
    if (!applying && key === PL_KEY && this === window.localStorage) { clearTimeout(scanTimer); scanTimer = setTimeout(scan, 500); }
    return r;
  };

  function writePlaylists(list) {
    if (!write(PL_KEY, list)) { toast(I18n.Tm('Could not save: the storage is full'), 'error'); return false; }
    // (Sync still sees this write and passes it on to linked devices)
    try { window.MurielCore.reloadFromStorage([PL_KEY]); } catch (e) {}
    return true;
  }

  function receivePlaylist(from, raw) {
    const inc = Core.cleanIncoming(raw);
    if (!inc) return;
    const e = shared[inc.sid];
    if (e && e.gone) return;
    const list = playlists();
    const known = list.some((p) => p && p.shared && p.shared.sid === inc.sid);
    // ours is newer: they get ours back
    if (known && e && e.t > inc.t) { const pl = list.find((p) => p.shared && p.shared.sid === inc.sid); send(from, { t: 'pl', pl: outgoing(pl) }); return; }
    const res = Core.applyShared(list, inc, from, known && e ? e.t : 0, () => `pl_${Date.now()}`);
    if (!res) return;
    const pl = res.list.find((p) => p.id === res.id);
    shared[inc.sid] = { t: inc.t, fp: fp(pl), with: pl.shared.with };
    saveShared();
    writePlaylists(res.list);
    if (!known) toast(I18n.Tm('{0} shared the playlist “{1}” with you', nameOf(from), pl.name));
    // the one who shared it with several friends passes each edit on to the others
    for (const c of pl.shared.with) if (c !== from) send(c, { t: 'pl', pl: { ...inc } });
  }

  // share (or stop sharing) a playlist with one friend
  function toggleShare(plId, code) {
    const list = playlists();
    const pl = list.find((p) => p && p.id === plId);
    if (!pl || !friends[code]) return;
    const sh = pl.shared || { sid: hex(8), with: [] };
    const on = !sh.with.includes(code);
    pl.shared = { ...sh, with: on ? [...sh.with, code] : sh.with.filter((c) => c !== code) };
    if (!pl.shared.with.length) delete pl.shared;
    shared[sh.sid] = pl.shared ? { t: Date.now(), fp: fp(pl), with: pl.shared.with } : { gone: Date.now() };
    saveShared();
    if (!writePlaylists(list)) return;
    if (on) { send(code, { t: 'pl', pl: outgoing(pl) }); toast(I18n.Tm('Shared with {0}', nameOf(code))); }
    else { send(code, { t: 'leave', sid: sh.sid }); toast(I18n.Tm('No longer shared with {0}', nameOf(code))); }
    if (on && !online(code)) toast(I18n.Tm('{0} gets it the next time you are both online', nameOf(code)));
  }

  // a friend stopped sharing it (or deleted it): it stays here as your own playlist
  function friendLeft(from, sid) {
    const list = playlists();
    const pl = list.find((p) => p && p.shared && p.shared.sid === sid);
    if (!pl) return;
    pl.shared = { ...pl.shared, with: pl.shared.with.filter((c) => c !== from) };
    if (!pl.shared.with.length) { delete pl.shared; shared[sid] = { gone: Date.now() }; }
    else shared[sid] = { t: 1, ...shared[sid], fp: fp(pl), with: pl.shared.with };
    saveShared();
    writePlaylists(list);
  }

  // ---------- connections ----------
  const peerId = (code) => `muriel-fr-${code.toLowerCase()}`;
  const serverOpts = () => ({ debug: 0, ...(read('muriel_sync_server') || {}) });
  let peer = null, retry = null, dialTimer = null;
  const conns = new Map(); // code -> { conn, ok, created }
  const npOf = new Map(); // code -> { track, playing, t }
  const online = (code) => { const s = conns.get(code); return !!(s && s.ok); };
  const nameOf = (code) => (friends[code] && friends[code].name) || Core.showCode(code);
  let pendingAdd = null; // { code, key, conn, timer }

  function startPeer() {
    if (peer || typeof window.Peer !== 'function') return;
    try { peer = new window.Peer(peerId(me.code), serverOpts()); } catch (e) { peer = null; return; }
    peer.on('open', dialAll);
    peer.on('connection', (conn) => accept(conn, false));
    peer.on('disconnected', () => setTimeout(() => { if (peer && !peer.destroyed && peer.disconnected) try { peer.reconnect(); } catch (e) {} }, 3000));
    peer.on('error', (err) => {
      const type = err && err.type;
      if (type === 'peer-unavailable') {
        if (pendingAdd && err.message && err.message.includes(peerId(pendingAdd.code))) addDone("No one with that code is online right now. Muriel+ has to be open on your friend's device.");
        return;
      }
      if (['unavailable-id', 'network', 'server-error', 'socket-error', 'socket-closed'].includes(type)) {
        stopPeer();
        clearTimeout(retry);
        retry = setTimeout(startPeer, type === 'unavailable-id' ? 15000 : 30000);
      }
    });
    clearInterval(dialTimer);
    dialTimer = setInterval(dialAll, 15000);
  }
  function stopPeer() {
    clearInterval(dialTimer);
    for (const { conn } of conns.values()) try { conn.close(); } catch (e) {}
    conns.clear();
    npOf.clear();
    if (peer) { try { peer.destroy(); } catch (e) {} peer = null; }
    render();
  }
  // only the smaller code dials, so two friends never open two connections to each other
  function dialAll() {
    if (!peer || peer.disconnected || document.hidden) return;
    for (const code of Object.keys(friends)) {
      if (!(me.code < code)) continue;
      const st = conns.get(code);
      if (st && (st.ok || Date.now() - st.created < 15000)) continue;
      if (st) { try { st.conn.close(); } catch (e) {} conns.delete(code); }
      try { accept(peer.connect(peerId(code), { reliable: true }), true, code); } catch (e) {}
    }
  }

  // both sides prove they hold the key they agreed on when they became friends
  function accept(conn, out, expect) {
    if (!conn) return;
    const nonce = hex(16);
    const st = { conn, ok: false, code: expect || null, created: Date.now() };
    if (expect) conns.set(expect, st);
    const fail = () => { try { conn.close(); } catch (e) {} };
    conn.on('open', () => { if (out) conn.send({ t: 'hi', code: me.code, nonce, v: 1 }); });
    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      const from = Core.cleanCode(msg.code);
      if (msg.t === 'add' && !out) {
        // someone who has our code adds us; the PeerJS id shows the code is theirs
        if (!Core.validCode(from) || from === me.code || conn.peer !== peerId(from) || typeof msg.key !== 'string' || !/^[0-9a-f]{64}$/.test(msg.key)) return fail();
        const isNew = !friends[from];
        friends[from] = { ...(friends[from] || {}), name: cleanName(msg.name) || Core.showCode(from), key: msg.key, t: Date.now() };
        saveFriends();
        conn.send({ t: 'added', code: me.code, name: myName() });
        if (isNew) toast(I18n.Tm('{0} added you as a friend', friends[from].name));
        setTimeout(fail, 1500);
        [2000, 6000].forEach((ms) => setTimeout(dialAll, ms));
        render();
        return;
      }
      if (msg.t === 'hi') {
        const f = friends[from];
        // they still have us, we removed them while they were away: tell them, instead of letting them knock forever
        if (!f && !out && conn.peer === peerId(from)) { conn.send({ t: 'unknown', code: me.code }); setTimeout(fail, 500); return; }
        if (!f || conn.peer !== peerId(from) || (expect && from !== expect) || !msg.nonce) return fail();
        if (!out) {
          const old = conns.get(from);
          if (old && old.conn !== conn) try { old.conn.close(); } catch (e) {}
          st.code = from;
          conns.set(from, st);
          conn.send({ t: 'hi', code: me.code, nonce, v: 1 });
        }
        conn.send({ t: 'proof', mac: Sync.sha256(`${f.key}|${msg.nonce}|${me.code}`) });
        return;
      }
      const f = st.code && friends[st.code];
      if (msg.t === 'unknown' && out && f && from === st.code && conn.peer === peerId(from)) { const n = f.name; forget(from); toast(I18n.Tm('{0} removed you as a friend', n)); return; }
      if (msg.t === 'proof') {
        if (!f || msg.mac !== Sync.sha256(`${f.key}|${nonce}|${st.code}`)) return fail();
        st.ok = true;
        conn.send({ t: 'me', name: myName(), photo: myPhoto() });
        conn.send({ t: 'np', np: myNp() });
        for (const pl of playlists()) if (pl && pl.shared && pl.shared.with.includes(st.code) && shared[pl.shared.sid]) conn.send({ t: 'pl', pl: outgoing(pl) });
        render();
        return;
      }
      if (!st.ok || !f) return;
      const code = st.code;
      if (msg.t === 'me') {
        f.name = cleanName(msg.name) || f.name;
        f.photo = typeof msg.photo === 'string' && msg.photo.startsWith('data:image/') && msg.photo.length < 400e3 ? msg.photo : '';
        saveFriends();
        render();
      } else if (msg.t === 'np') {
        const n = msg.np;
        if (n && n.track && typeof n.track === 'object') npOf.set(code, { track: n.track, playing: !!n.playing, t: Date.now() }); else npOf.delete(code);
        render();
      } else if (msg.t === 'pl') receivePlaylist(code, msg.pl);
      else if (msg.t === 'leave' && typeof msg.sid === 'string') friendLeft(code, msg.sid);
      else if (msg.t === 'unfriend') { forget(code); toast(I18n.Tm('{0} removed you as a friend', f.name)); }
    });
    const gone = () => { if (st.code && conns.get(st.code) === st) { conns.delete(st.code); npOf.delete(st.code); } render(); };
    conn.on('close', gone);
    conn.on('error', gone);
  }
  const cleanName = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, 32);
  function send(code, msg) { const st = conns.get(code); if (st && st.ok) try { st.conn.send(msg); } catch (e) {} }

  // ---------- adding and removing ----------
  let addState = null; // { busy } or { error }
  function addFriend(raw) {
    const code = Core.cleanCode(raw);
    if (!Core.validCode(code)) { addState = { error: 'A friend code has 8 letters and numbers, like K7M2-9QXP.' }; render(); return; }
    if (code === me.code) { addState = { error: "That's your own code." }; render(); return; }
    if (friends[code]) { addState = { error: 'Already your friend.' }; render(); return; }
    if (!peer || peer.disconnected) { addState = { error: "Couldn't reach the friends service. Check your internet connection." }; render(); startPeer(); return; }
    const key = hex(32);
    const conn = peer.connect(peerId(code), { reliable: true });
    pendingAdd = { code, key, conn, timer: setTimeout(() => addDone("No answer. Check the code, and that Muriel+ is open on your friend's device."), 20000) };
    conn.on('open', () => conn.send({ t: 'add', code: me.code, name: myName(), key }));
    conn.on('data', (msg) => {
      if (!msg || msg.t !== 'added' || !pendingAdd || pendingAdd.conn !== conn || Core.cleanCode(msg.code) !== code) return;
      friends[code] = { ...(friends[code] || {}), name: cleanName(msg.name) || Core.showCode(code), key, t: Date.now() };
      saveFriends();
      toast(I18n.Tm('{0} is now your friend', friends[code].name));
      addDone('');
      [1000, 4000].forEach((ms) => setTimeout(dialAll, ms));
    });
    addState = { busy: true };
    render();
  }
  function addDone(error) {
    if (!pendingAdd) return;
    clearTimeout(pendingAdd.timer);
    try { pendingAdd.conn.close(); } catch (e) {}
    pendingAdd = null;
    addState = error ? { error } : null;
    render();
  }
  // a removed friend's shared playlists stay here as your own
  function forget(code) {
    const st = conns.get(code);
    if (st) try { st.conn.close(); } catch (e) {}
    conns.delete(code);
    npOf.delete(code);
    delete friends[code];
    saveFriends();
    const list = playlists();
    let changed = false;
    for (const pl of list) {
      if (!pl || !pl.shared || !pl.shared.with.includes(code)) continue;
      pl.shared = { ...pl.shared, with: pl.shared.with.filter((c) => c !== code) };
      if (!pl.shared.with.length) { shared[pl.shared.sid] = { gone: Date.now() }; delete pl.shared; }
      changed = true;
    }
    if (changed) { saveShared(); writePlaylists(list); }
    render();
  }
  function removeFriend(code) {
    send(code, { t: 'unfriend' });
    setTimeout(() => forget(code), 300);
  }

  // ---------- what you're listening to ----------
  const trackInfo = (t) => (t ? { id: t.id, title: t.title, artist: t.artist, album: t.album, thumbnail: t.thumbnail, platform: t.platform, url: t.url, duration: t.duration } : null);
  const myNp = () => { const C = window.MurielCore; return C && C.state.currentTrack ? { track: trackInfo(C.state.currentTrack), playing: !!C.state.isPlaying } : null; };
  let lastNp = '';
  function publishNp() {
    const np = myNp();
    const key = JSON.stringify(np && [np.track.id, np.track.url, np.track.title, np.playing]);
    if (key === lastNp) return;
    lastNp = key;
    for (const [code, st] of conns) if (st.ok) send(code, { t: 'np', np });
  }

  // ---------- drawing ----------
  const ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/></svg>';
  const PLAY = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
  const initial = (n) => (Array.from(String(n || '').trim())[0] || '?').toUpperCase();
  const face = (f, code) => (f && f.photo
    ? `<span class="profile-avatar lg photo" style="background:var(--md-sys-color-surface-variant) center/cover no-repeat url('${f.photo}')" aria-hidden="true"></span>`
    : `<span class="profile-avatar lg" style="background:var(--md-sys-color-secondary-container);color:var(--md-sys-color-on-secondary-container)" aria-hidden="true">${esc(initial(nameOf(code)))}</span>`);
  const songLine = (np) => `${np.track.title || I18n.T('Unknown')}${np.track.artist ? ` · ${np.track.artist}` : ''}`;
  function status(code) {
    if (!online(code)) return `<span data-i18n>Offline</span>`;
    const np = npOf.get(code);
    if (np && np.playing) return `<span class="sync-online">${I18n.Th('Listening to {0}', esc(songLine(np)))}</span>`;
    return `<span class="sync-online" data-i18n>Online</span>`;
  }
  const playBtn = (code) => { const np = npOf.get(code); return online(code) && np && np.track ? `<button class="btn-outline-pill" type="button" data-act="play" data-code="${esc(code)}">${PLAY}<span data-i18n>Play it too</span></button>` : ''; };

  let section = null;
  function mount() {
    const nav = document.getElementById('settings-nav');
    const about = document.getElementById('settings-section-about');
    if (!nav || !about || section) return;
    const btn = document.createElement('button');
    btn.className = 'settings-nav-btn';
    btn.dataset.cat = 'friends';
    btn.innerHTML = `${ICON}<span data-i18n>Friends</span>`;
    nav.insertBefore(btn, nav.querySelector('[data-cat="sync"]') || nav.querySelector('[data-cat="storage"]') || nav.querySelector('[data-cat="about"]'));
    section = document.createElement('div');
    section.className = 'settings-section friends-section';
    section.dataset.cat = 'friends';
    about.parentElement.insertBefore(section, about.parentElement.querySelector('.profile-section, .sync-section') || about);
    section.addEventListener('click', onClick);
    section.addEventListener('submit', onSubmit);
    section.addEventListener('change', onChange);
  }

  function render() {
    renderHome();
    if (shareMenu) drawShareMenu();
    if (!section) return;
    const typing = document.activeElement && section.contains(document.activeElement) && document.activeElement.classList.contains('friend-code-input') ? document.activeElement.value : null;
    const codes = Object.keys(friends).sort((a, b) => (online(b) - online(a)) || nameOf(a).localeCompare(nameOf(b)));
    const note = addState && addState.error ? `<span class="sync-note sync-error" data-i18n>${esc(addState.error)}</span>`
      : addState && addState.busy ? '<span class="sync-note" data-i18n>Adding…</span>'
        : '<span class="sync-note" data-i18n>Enter the code your friend sees in their Settings → Friends.</span>';
    section.innerHTML = `<span class="settings-section-title" data-i18n>Friends</span>
      <div class="m3-group"><div class="setting-item"><div class="sync-intro">
        <b data-i18n>Listen along with your friends</b>
        <span data-i18n>See what your friends are listening to, play the same song, and share playlists you can both change. Free, no account: your apps talk to each other directly while they're open.</span>
      </div></div></div>
      <div class="m3-group">
        <div class="setting-item sync-block"><span class="setting-name" data-i18n>Your friend code</span>
          <div class="sync-row"><div class="sync-code" data-no-i18n>${Core.showCode(me.code)}</div><button class="btn-outline-pill" type="button" data-act="copy" data-i18n>Copy</button></div>
          <span class="sync-note" data-i18n>Give it to a friend so they can add you.</span></div>
        <div class="setting-item sync-block"><span class="setting-name" data-i18n>Your name for friends</span>
          <input class="m3-input friend-name-input" maxlength="32" value="${esc(localStorage.getItem(K.name) || '')}" placeholder="${esc(myName())}" autocomplete="off" spellcheck="false" data-no-i18n></div>
      </div>
      <div class="m3-group"><div class="setting-item sync-block"><span class="setting-name" data-i18n>Add a friend</span>
        <form class="sync-join friend-add"><input class="m3-input friend-code-input" placeholder="Code" data-i18n-attr="placeholder" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="9">
        <button class="btn-pill-primary" type="submit"${addState && addState.busy ? ' disabled' : ''} data-i18n>Add</button></form>${note}</div></div>
      ${codes.length ? `<div class="m3-group">${codes.map((c) => `<div class="setting-item sync-device">${face(friends[c], c)}<div class="sync-dev-text"><b data-no-i18n>${esc(nameOf(c))}</b>${status(c)}</div>${playBtn(c)}<button class="btn-outline-pill" type="button" data-act="remove" data-code="${esc(c)}" data-i18n>Remove</button></div>`).join('')}</div>` : ''}`;
    if (typing !== null) { const i = section.querySelector('.friend-code-input'); if (i) { i.value = typing; i.focus(); } }
  }

  // home: friends who are online, and what they're playing
  function renderHome() {
    let box = document.getElementById('section-friends');
    if (!box) {
      const anchor = document.getElementById('section-sync-invite') || document.getElementById('section-home-playlists');
      if (!anchor) return;
      box = document.createElement('div');
      box.id = 'section-friends';
      box.className = 'section-block';
      anchor.before(box);
      box.addEventListener('click', onClick);
    }
    const on = Object.keys(friends).filter(online);
    box.hidden = !on.length;
    if (!on.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="onrepeat-head"><h3 class="section-title" data-i18n>Friends online</h3></div>
      <div class="m3-group">${on.map((c) => `<div class="setting-item sync-device">${face(friends[c], c)}<div class="sync-dev-text"><b data-no-i18n>${esc(nameOf(c))}</b>${status(c)}</div>${playBtn(c)}</div>`).join('')}</div>`;
  }

  function onSubmit(e) {
    e.preventDefault();
    const i = e.target.querySelector('.friend-code-input');
    if (i) addFriend(i.value);
  }
  function onChange(e) {
    if (!e.target.classList.contains('friend-name-input')) return;
    const v = cleanName(e.target.value);
    try { if (v) localStorage.setItem(K.name, v); else localStorage.removeItem(K.name); } catch (err) {}
    for (const [code, st] of conns) if (st.ok) send(code, { t: 'me', name: myName(), photo: myPhoto() });
  }
  function onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act, code = b.dataset.code;
    if (act === 'copy') {
      const text = Core.showCode(me.code);
      (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => toast(I18n.Tm('Code copied')), () => toast(text));
    } else if (act === 'remove' && friends[code]) {
      if (confirm(I18n.Tf('Remove {0} from your friends? Playlists you share stay with each of you.', nameOf(code)))) removeFriend(code);
    } else if (act === 'play') {
      const np = npOf.get(code);
      if (np && np.track) window.MurielCore.playTrack(np.track);
    }
  }

  // ---------- the "person +" button on a playlist ----------
  const SHARE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/></svg>';
  const CHECK = '<svg class="profile-menu-check" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
  let shareBtn = null, shareMenu = null;
  function mountShare() {
    const anchor = document.getElementById('btn-share-playlist');
    if (!anchor || shareBtn) return;
    shareBtn = document.createElement('button');
    shareBtn.className = 'btn-icon-pill';
    shareBtn.id = 'btn-friends-playlist';
    shareBtn.title = I18n.T('Share with a friend');
    shareBtn.setAttribute('aria-label', shareBtn.title);
    shareBtn.setAttribute('aria-haspopup', 'menu');
    shareBtn.innerHTML = SHARE;
    anchor.after(shareBtn);
    shareBtn.addEventListener('click', (e) => { e.stopPropagation(); if (shareMenu) closeShare(); else openShare(); });
  }
  function openShare() {
    shareMenu = document.createElement('div');
    shareMenu.className = 'profile-menu';
    shareMenu.setAttribute('role', 'menu');
    document.body.appendChild(shareMenu);
    drawShareMenu();
    const r = shareBtn.getBoundingClientRect();
    shareMenu.style.top = `${Math.round(r.bottom + 6)}px`;
    shareMenu.style.left = `${Math.max(8, Math.min(Math.round(r.left), window.innerWidth - 268))}px`;
    shareMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = e.target.closest('.profile-menu-item');
      if (!b) return;
      if (b.dataset.act === 'friends') { closeShare(); const nav = document.getElementById('nav-settings'); if (nav) nav.click(); if (window.showSettingsCategory) window.showSettingsCategory('friends'); return; }
      const id = window.MurielCore.state.currentPlaylistId;
      if (id && b.dataset.code) toggleShare(id, b.dataset.code);
    });
    requestAnimationFrame(() => shareMenu && shareMenu.classList.add('open'));
  }
  function drawShareMenu() {
    const id = window.MurielCore && window.MurielCore.state.currentPlaylistId;
    const pl = playlists().find((p) => p && p.id === id);
    const withs = (pl && pl.shared && pl.shared.with) || [];
    const codes = Object.keys(friends);
    const rows = codes.map((c) => `<button type="button" class="profile-menu-item" role="menuitemcheckbox" aria-checked="${withs.includes(c)}" data-code="${esc(c)}">${face(friends[c], c)}<span class="profile-menu-name" data-no-i18n>${esc(nameOf(c))}</span>${withs.includes(c) ? CHECK : ''}</button>`);
    shareMenu.innerHTML = `<div class="profile-menu-head">${I18n.Th(codes.length ? 'Share with' : 'No friends yet')}</div>${rows.join('')}<div class="profile-menu-sep"></div>
      <button type="button" class="profile-menu-item" role="menuitem" data-act="friends"><span class="profile-menu-icon">${ICON}</span><span class="profile-menu-name">${I18n.Th('Add a friend')}</span></button>`;
  }
  function closeShare() { if (shareMenu) { shareMenu.remove(); shareMenu = null; } }
  document.addEventListener('click', closeShare);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeShare(); });
  window.addEventListener('muriel:playlist-open', () => { mountShare(); closeShare(); });

  // ---------- start ----------
  function hook() {
    const C = window.MurielCore;
    if (C && C.audio) {
      window.addEventListener('muriel:track', publishNp);
      C.audio.addEventListener('playing', publishNp);
      C.audio.addEventListener('pause', publishNp);
    }
    mount();
    mountShare();
    startPeer();
    scan();
    render();
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (!peer) startPeer(); else if (peer.disconnected) try { peer.reconnect(); } catch (e) {} dialAll(); } });
  window.addEventListener('online', () => { if (!peer) startPeer(); dialAll(); });
  window.addEventListener('muriel:i18n', render);
  // the profile photo changed (Settings → Profiles, or from a linked device): friends see the new one
  window.addEventListener('muriel:profile-photo', () => { for (const [code, st] of conns) if (st.ok) send(code, { t: 'me', name: myName(), photo: myPhoto() }); });
  if (window.MurielCore) hook(); else window.addEventListener('muriel:ready', hook, { once: true });

  window.MurielFriends = {
    code: () => me.code,
    list: () => Object.keys(friends).map((c) => ({ code: c, name: nameOf(c), online: online(c), np: npOf.get(c) || null })),
    add: addFriend,
    remove: removeFriend,
    share: toggleShare,
    // before switching profiles (profiles.js): free this profile's code on the service now
    stop: stopPeer,
  };
})();
