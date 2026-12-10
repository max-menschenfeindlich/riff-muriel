// Dig Collection: albums earn their cover by being listened to. 500 minutes on an album turns its cover silver,
// 1000 gold, 10 000 multicolour. Minutes come from Wrapped (encore.js: what you actually listened to, all time),
// the album from the song (a YouTube upload with no album name can't count). The tiers and totals are decided in
// library-pages.js (albumAchievements); this draws the shelf, says when an album levels up, and dresses the
// Now playing cover (and the 3D CD) of an album that has earned it.
(() => {
  const Lib = window.MurielLibrary;
  if (!Lib || !Lib.albumAchievements) return;
  const I18n = window.MurielI18n || { T: (s) => s, Tf: (s, ...a) => String(s).replace(/\{(\d)\}/g, (_, i) => a[i]), Th: (s, ...a) => String(s).replace(/\{(\d)\}/g, (_, i) => a[i]) };
  const SEEN_KEY = 'dig_album_tiers';
  const TIER_NAME = { silver: 'Silver', gold: 'Gold', rainbow: 'Multicolour' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (typeof u === 'string' && /^(https?:|data:image\/|blob:|assets\/)/i.test(u) ? u : '');

  // songs listened to all time, each with its album: from Wrapped's memory of the song, or from the library
  // (songs Wrapped remembered before it kept album names)
  function albums() {
    const E = window.MurielEncore;
    const C = window.MurielCore;
    if (!E) return [];
    const known = new Map();
    const learn = (t) => { if (t && t.album && t.id) known.set(`${t.platform || 'youtube'}:${t.id}`, t.album); };
    if (C && C.state) {
      (C.state.favorites || []).forEach(learn);
      (C.state.history || []).forEach(learn);
      (C.state.playlists || []).forEach((p) => (p && p.tracks || []).forEach(learn));
    }
    let st;
    try { st = E.stats('all'); } catch (e) { return []; }
    return Lib.albumAchievements(st.songs.map((s) => ({
      album: (s.raw && s.raw.al) || known.get(s.key) || '',
      artist: (s.raw && s.raw.a) || s.artist,
      secs: s.secs,
      plays: s.plays,
      key: s.key,
      cover: (s.raw && s.raw.th) || '',
    })));
  }

  // ---------- levelling up ----------
  const seen = () => { try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}') || {}; } catch (e) { return {}; } };
  const RANK = { silver: 1, gold: 2, rainbow: 3 };
  let cache = [];
  function check(announce = true) {
    cache = albums();
    const before = seen();
    const now = {};
    for (const a of cache) if (a.tier) now[a.key] = a.tier;
    const ups = cache.filter((a) => a.tier && (RANK[a.tier] || 0) > (RANK[before[a.key]] || 0));
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(now)); } catch (e) {}
    // the first look only takes stock: years of listening don't all pop at once
    if (announce && localStorage.getItem(SEEN_KEY + '_init') && ups.length) {
      const a = ups[0];
      const C = window.MurielCore;
      if (C && C.toast) C.toast(ups.length === 1 ? I18n.Tf('{0} cover unlocked: {1}', I18n.T(TIER_NAME[a.tier]), a.title) : I18n.Tf('{0} album covers unlocked', ups.length), 'success');
    }
    try { localStorage.setItem(SEEN_KEY + '_init', '1'); } catch (e) {}
    dressNowPlaying();
    if (overlay) draw();
  }
  function tierOfTrack(t) {
    if (!t || !t.album) return null;
    const k = Lib.albumKey(t.album, t.artist);
    const a = cache.find((x) => x.key === k);
    return a ? a.tier : null;
  }
  function dressNowPlaying() {
    const box = document.getElementById('cover-container');
    if (!box) return;
    const C = window.MurielCore;
    const tier = tierOfTrack(C && C.state && C.state.currentTrack);
    box.classList.remove('dig-tier-silver', 'dig-tier-gold', 'dig-tier-rainbow');
    if (tier) box.classList.add(`dig-tier-${tier}`);
  }

  // a cover picture in its tier's finish, for the 3D CD (WebGL takes a picture, not CSS)
  function tint(src, tier) {
    return new Promise((resolve) => {
      if (!tier) { resolve(src); return; }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const n = 512;
          const c = document.createElement('canvas');
          c.width = c.height = n;
          const g = c.getContext('2d');
          g.filter = tier === 'silver' ? 'grayscale(1) contrast(1.15) brightness(1.1)' : tier === 'gold' ? 'sepia(1) saturate(2.4) hue-rotate(-12deg) brightness(1.05)' : 'saturate(1.3)';
          g.drawImage(img, 0, 0, n, n);
          g.filter = 'none';
          const grad = g.createLinearGradient(0, 0, n, n);
          if (tier === 'rainbow') ['#ff3d7f', '#ffd23f', '#2ec4b6', '#3d5afe', '#b14aed'].forEach((col, i, all) => grad.addColorStop(i / (all.length - 1), col));
          else {
            const hi = tier === 'gold' ? 'rgba(255,236,160,.55)' : 'rgba(255,255,255,.55)';
            grad.addColorStop(0, hi); grad.addColorStop(0.45, 'rgba(0,0,0,0)'); grad.addColorStop(0.55, 'rgba(0,0,0,0)'); grad.addColorStop(1, hi);
          }
          g.globalCompositeOperation = tier === 'rainbow' ? 'color' : 'overlay';
          g.globalAlpha = tier === 'rainbow' ? 0.55 : 1;
          g.fillStyle = grad;
          g.fillRect(0, 0, n, n);
          resolve(c.toDataURL('image/jpeg', 0.9));
        } catch (e) { resolve(src); }
      };
      img.onerror = () => resolve(src);
      img.src = src;
    });
  }

  // ---------- the shelf ----------
  let overlay = null;
  let tab = 'cds';
  function draw() {
    if (!overlay) return;
    overlay.querySelectorAll('.dig-col-tab').forEach((b) => { const on = b.dataset.tab === tab; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); });
    if (tab === 'cds') { drawShelf(); return; }
    const list = cache;
    const count = (t) => list.filter((a) => a.tier === t).length;
    const body = overlay.querySelector('.dig-col-body');
    const cards = list.slice(0, 200).map((a) => {
      const pct = Math.round(a.progress * 100);
      const goal = a.next ? I18n.Th('{0} / {1} min to {2}', a.minutes.toLocaleString(), a.nextMin.toLocaleString(), I18n.T(TIER_NAME[a.next])) : I18n.Th('{0} min · all unlocked', a.minutes.toLocaleString());
      return `<div class="dig-col-card${a.tier ? ` has-tier` : ''}">
        <div class="dig-col-cover${a.tier ? ` dig-tier-${a.tier}` : ''}">${safeUrl(a.cover) ? `<img src="${esc(safeUrl(a.cover))}" alt="" loading="lazy">` : '<span class="dig-col-blank"></span>'}${a.tier ? `<span class="dig-col-badge">${esc(I18n.T(TIER_NAME[a.tier]))}</span>` : ''}</div>
        <b>${esc(a.title)}</b><span>${esc(a.artist)}</span>
        <div class="dig-col-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>
        <small>${goal}</small>
      </div>`;
    }).join('');
    body.innerHTML = `
      <div class="dig-col-tiers">
        <div><span class="dig-col-dot dig-tier-silver"></span><b>${count('silver')}</b> ${esc(I18n.T('Silver'))}<small>500 min</small></div>
        <div><span class="dig-col-dot dig-tier-gold"></span><b>${count('gold')}</b> ${esc(I18n.T('Gold'))}<small>1 000 min</small></div>
        <div><span class="dig-col-dot dig-tier-rainbow"></span><b>${count('rainbow')}</b> ${esc(I18n.T('Multicolour'))}<small>10 000 min</small></div>
      </div>
      ${list.length ? `<div class="dig-col-grid">${cards}</div>` : `<p class="dig-col-empty">${esc(I18n.T('Listen to albums to fill your collection. Songs count when they have an album name (Edit info can add one).'))}</p>`}`;
  }
  function open() {
    check(false);
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.className = 'dig-col';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', I18n.T('Collection'));
    overlay.innerHTML = `<div class="dig-col-panel"><div class="dig-col-head"><h2>${esc(I18n.T('Collection'))}</h2>
      <div class="dig-col-tabs" role="tablist"><button type="button" role="tab" class="dig-col-tab" data-tab="cds">${esc(I18n.T('My CDs'))}</button><button type="button" role="tab" class="dig-col-tab" data-tab="ach">${esc(I18n.T('Achievements'))}</button></div>
      <button type="button" class="btn-icon-pill dig-col-close" aria-label="${esc(I18n.T('Close'))}">✕</button></div><div class="dig-col-body"></div></div>`;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('.dig-col-close')) { close(); return; }
      const f = e.target.closest('.dig-cd-filter');
      if (f) { shelfFilter = f.dataset.filter; try { localStorage.setItem(FILTER_KEY, shelfFilter); } catch (err) {} draw(); return; }
      const t = e.target.closest('.dig-col-tab');
      if (t) { tab = t.dataset.tab; draw(); return; }
      const cd = e.target.closest('.dig-cd');
      if (cd && cache[+cd.dataset.i]) viewCd(cache[+cd.dataset.i]);
    });
    document.addEventListener('keydown', onKey);
    draw();
    overlay.querySelector('.dig-col-close').focus();
  }
  function close() {
    if (viewer) { closeViewer(); return; } // Escape / ✕ in the 3D view goes back to the shelf first
    if (!overlay) return;
    overlay.remove();
    overlay = null;
    document.removeEventListener('keydown', onKey);
  }
  const onKey = (e) => { if (e.key === 'Escape') close(); };

  // ---------- My CDs: the albums you listen to, as jewel cases on a shelf ----------
  // Dig: filters, so the albums played once don't bury the ones you come back to
  const FILTER_KEY = 'dig_cd_filter';
  const FILTERS = {
    all: { label: 'All', keep: () => true },
    replayed: { label: 'Played again', keep: (a) => (a.songs > 0 ? a.plays / a.songs : 0) >= 2 }, // each song twice on average
    hour: { label: '1 h or more', keep: (a) => a.minutes >= 60 },
    tier: { label: 'Unlocked covers', keep: (a) => !!a.tier },
  };
  let shelfFilter = (() => { try { return localStorage.getItem(FILTER_KEY) || 'all'; } catch (e) { return 'all'; } })();
  function drawShelf() {
    const body = overlay.querySelector('.dig-col-body');
    if (!cache.length) { body.innerHTML = `<p class="dig-col-empty">${esc(I18n.T('Listen to albums to fill your collection. Songs count when they have an album name (Edit info can add one).'))}</p>`; return; }
    if (!FILTERS[shelfFilter]) shelfFilter = 'all';
    const shown = cache.map((a, i) => [a, i]).filter(([a]) => FILTERS[shelfFilter].keep(a));
    const chips = Object.entries(FILTERS).map(([id, f]) => `<button type="button" class="dig-col-tab dig-cd-filter${id === shelfFilter ? ' active' : ''}" data-filter="${id}" aria-pressed="${id === shelfFilter}">${esc(I18n.T(f.label))}</button>`).join('');
    body.innerHTML = `<div class="dig-col-filters" role="group" aria-label="${esc(I18n.T('Filter'))}">${chips}</div>
      <p class="dig-col-hint">${esc(I18n.Tf('{0} CDs · tap one to hold it in 3D, turn it over for its tracklist', shown.length))}</p>
      ${shown.length ? '' : `<p class="dig-col-empty">${esc(I18n.T('No CDs match this filter yet'))}</p>`}
      <div class="dig-shelf">${shown.slice(0, 300).map(([a, i]) => `
        <button type="button" class="dig-cd" data-i="${i}" aria-label="${esc(`${a.title}, ${a.artist}`)}">
          <span class="dig-cd-case${a.tier ? ` dig-tier-${a.tier}` : ''}">${safeUrl(a.cover) ? `<img src="${esc(safeUrl(a.cover))}" alt="" loading="lazy">` : ''}</span>
          <b>${esc(a.title)}</b><span>${esc(a.artist)}</span>
        </button>`).join('')}</div>`;
  }

  // ---------- one CD in 3D: the case turns in your hand, its back has the tracklist ----------
  const BASE = () => { const C = window.MurielCore; return C && C.state && C.state.serverPort ? `http://127.0.0.1:${C.state.serverPort}` : ''; };
  function loadThree() {
    if (window.THREE && window.THREE_ADDONS) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const old = document.querySelector('script[data-cd3d]') || [...document.scripts].find((x) => /cd3d\.bundle\.js$/.test(x.src));
      if (old) { old.addEventListener('load', resolve); old.addEventListener('error', reject); if (window.THREE) resolve(); return; }
      const sc = document.createElement('script');
      sc.src = 'assets/cd3d/cd3d.bundle.js';
      sc.dataset.cd3d = '1';
      sc.onload = resolve;
      sc.onerror = reject;
      document.head.appendChild(sc);
    });
  }
  // Dig: the album's songs from the app it was listened on (SoundCloud, YouTube Music; iTunes for the rest, then
  // your own songs of it), with the titles you gave them (Edit info), and its Wikipedia page when there is one
  const titleKey = (t) => Lib.albumKey(t, 'x').split('|')[0];
  const sameTitle = (x, y) => { const p = titleKey(x), q = titleKey(y); return !!p && !!q && (p === q || p.startsWith(q) || q.startsWith(p)); };
  function libraryTracks() {
    const C = window.MurielCore;
    const st = (C && C.state) || {};
    return [...(st.favorites || []), ...(st.playlists || []).flatMap((p) => (p && p.tracks) || []), ...(st.history || [])].filter((t) => t && t.id && t.title);
  }
  async function albumInfo(a) {
    const info = { tracks: [], year: '', cover: a.cover, wiki: null };
    const base = BASE();
    const mine = libraryTracks();
    const byKey = new Map(mine.map((t) => [`${t.platform || 'youtube'}:${t.id}`, t]));
    const yours = (platform, t) => { const own = byKey.get(`${platform}:${t.id}`); return (own && own.title) || String(t.title || ''); };
    // the platform most of the album was played from
    const count = {};
    for (const k of a.keys || []) { const p = String(k).split(':')[0]; count[p] = (count[p] || 0) + 1; }
    const platform = Object.keys(count).sort((x, y) => count[y] - count[x])[0] || 'youtube';
    const sources = [...(platform === 'soundcloud' ? [['soundcloud', 'sc']] : [['youtube', 'ytm']]), ['', '']];
    if (base) {
      for (const [plat, source] of sources) {
        try {
          const q = new URLSearchParams({ q: `${a.title} ${a.artist}` });
          if (plat) q.set('platform', plat);
          const found = await (await fetch(`${base}/api/albums/search?${q}`)).json();
          const al = found && found.success ? Lib.pickTrackAlbum(found.albums, { artist: a.artist, album: a.title }) : null;
          if (!al || !sameTitle(al.title, a.title)) continue;
          const tq = new URLSearchParams({ id: al.id, title: al.title, artist: al.artist });
          if (source) tq.set('source', source);
          const data = await (await fetch(`${base}/api/album-tracks?${tq}`)).json();
          if (!(data && data.success && Array.isArray(data.tracks) && data.tracks.length)) continue;
          info.tracks = data.tracks.slice(0, 60).map((t) => ({ title: source ? yours(plat, t) : String(t.title || ''), duration: Number(t.duration) || Math.round((Number(t.durationMs) || 0) / 1000) }));
          info.year = (data.album && data.album.year) || al.year || '';
          info.cover = a.cover || (data.album && data.album.cover) || al.cover;
          break;
        } catch (e) {}
      }
    }
    // found nowhere (an archive upload, a mixtape): the album's songs you have
    if (!info.tracks.length) {
      const seen = new Set();
      info.tracks = mine.filter((t) => t.album && Lib.albumKey(t.album, t.artist) === a.key && !seen.has(Lib.songGroupKey(t.title, t.artist)) && seen.add(Lib.songGroupKey(t.title, t.artist)))
        .sort((x, y) => (Number(x.no) || 999) - (Number(y.no) || 999))
        .map((t) => ({ title: t.title, duration: Number(t.duration) || 0 }));
    }
    const langs = [...new Set([String((window.MurielI18n && window.MurielI18n.lang) || navigator.language || 'en').slice(0, 2).toLowerCase(), 'en'])];
    for (const lang of langs) {
      if (!/^[a-z]{2}$/.test(lang)) continue;
      try {
        const q = new URLSearchParams({ action: 'query', list: 'search', srsearch: `${a.title} ${a.artist}`, srlimit: '8', format: 'json', origin: '*' });
        const r = await (await fetch(`https://${lang}.wikipedia.org/w/api.php?${q}`)).json();
        const title = Lib.pickWikiArticle(r && r.query && r.query.search, a.title);
        if (title) { info.wiki = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`; break; }
      } catch (e) {}
    }
    return info;
  }
  // Dig: the official back of the CD (Cover Art Archive, through MusicBrainz) when it had a physical release
  async function officialBack(a) {
    try {
      const q = `release:"${a.title.replace(/"/g, '')}" AND artist:"${a.artist.replace(/"/g, '')}" AND format:CD`;
      const r = await (await fetch(`https://musicbrainz.org/ws/2/release/?query=${encodeURIComponent(q)}&fmt=json&limit=5`)).json();
      for (const rel of ((r && r.releases) || []).filter((x) => x && x.id && x.score >= 90 && sameTitle(x.title, a.title))) {
        const res = await fetch(`https://coverartarchive.org/release/${rel.id}`);
        if (!res.ok) continue;
        const img = ((await res.json()).images || []).find((i) => i && i.back);
        const url = img && ((img.thumbnails && (img.thumbnails['1200'] || img.thumbnails.large)) || img.image);
        if (url) return String(url).replace(/^http:/, 'https:');
      }
    } catch (e) {}
    return '';
  }
  // the cover's average colour, for a back made here
  function coverColour(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const c = document.createElement('canvas'); c.width = c.height = 16;
          const g = c.getContext('2d'); g.drawImage(img, 0, 0, 16, 16);
          const d = g.getImageData(0, 0, 16, 16).data;
          let r = 0, gr = 0, b = 0;
          for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i + 1]; b += d[i + 2]; }
          const n = d.length / 4;
          resolve([Math.round(r / n), Math.round(gr / n), Math.round(b / n)]);
        } catch (e) { resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }
  const mmss = (s) => (s > 0 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '');
  // the back insert: title, the numbered tracklist, a barcode; drawn on a canvas for the 3D case
  function backPicture(a, info, rgb) {
    const W = 1100, H = 1000;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    // the cover's colour, with text that reads on it
    const [r, gg, b] = rgb || [11, 30, 63];
    const light = (0.299 * r + 0.587 * gg + 0.114 * b) > 150;
    const ink = light ? '#111418' : '#F4F6FA', soft = light ? 'rgba(17,20,24,.65)' : 'rgba(244,246,250,.7)';
    const shade = (k) => `rgb(${Math.round(r * k)},${Math.round(gg * k)},${Math.round(b * k)})`;
    const bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, shade(1)); bg.addColorStop(1, shade(0.8));
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.fillStyle = shade(0.65); g.fillRect(0, 0, 70, H); // the spine strip
    g.save(); g.translate(48, H - 40); g.rotate(-Math.PI / 2); g.fillStyle = ink; g.font = '700 34px system-ui, sans-serif';
    g.fillText(`${a.artist} — ${a.title}`.slice(0, 60), 0, 0); g.restore();
    const fit = (text, max) => { let t = String(text); while (t.length > 1 && g.measureText(t).width > max) t = t.slice(0, -2) + '…'; return t; };
    g.fillStyle = ink; g.font = '700 54px system-ui, sans-serif';
    g.fillText(fit(a.title, W - 180), 110, 110);
    g.fillStyle = soft; g.font = '500 34px system-ui, sans-serif';
    g.fillText(fit([a.artist, info.year].filter(Boolean).join(' · '), W - 180), 110, 160);
    const list = info.tracks.length ? info.tracks : [];
    const cols = list.length > 14 ? 2 : 1;
    const per = Math.ceil(list.length / cols) || 1;
    const lineH = Math.min(46, Math.floor(640 / per));
    g.font = `500 ${Math.max(20, lineH - 14)}px system-ui, sans-serif`;
    list.forEach((t, i) => {
      const col = Math.floor(i / per), row = i % per;
      const x = 110 + col * ((W - 160) / cols), y = 240 + row * lineH;
      const w = (W - 180) / cols - 20;
      g.fillStyle = soft; g.fillText(String(i + 1).padStart(2, '0'), x, y);
      g.fillStyle = ink; g.fillText(fit(t.title, w - 150), x + 56, y);
      g.fillStyle = soft; const d = mmss(t.duration); g.fillText(d, x + w - g.measureText(d).width, y);
    });
    if (!list.length) { g.fillStyle = soft; g.font = '500 32px system-ui, sans-serif'; g.fillText(I18n.T('Tracklist not found'), 110, 260); }
    // barcode + logo
    g.fillStyle = '#FFFFFF'; g.fillRect(W - 300, H - 150, 220, 100);
    g.fillStyle = '#111418';
    let x = W - 290; let seed = [...a.key].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7);
    while (x < W - 92) { seed = (seed * 1103515245 + 12345) >>> 0; const w = 2 + (seed % 5); g.fillRect(x, H - 140, w, 80); x += w + 2 + ((seed >> 8) % 4); }
    g.fillStyle = ink; g.font = '700 44px system-ui, sans-serif'; g.fillText('dig', 110, H - 70);
    return c;
  }

  let viewer = null; // { el, renderer, raf, ro, controls, dispose }
  function closeViewer() {
    if (!viewer) return;
    viewer.dispose();
    viewer.el.remove();
    viewer = null;
    if (overlay) overlay.querySelector('.dig-col-panel').classList.remove('viewing');
  }
  async function viewCd(a) {
    closeViewer();
    const el = document.createElement('div');
    el.className = 'dig-cdview';
    el.innerHTML = `<div class="dig-cdview-stage"><div class="dig-cdview-3d" aria-label="${esc(I18n.Tf('{0}, in 3D', a.title))}"></div>
        <div class="dig-cdview-actions"><button type="button" class="btn-pill-primary dig-cd-flip">${esc(I18n.T('Turn over'))}</button><button type="button" class="btn-outline-pill dig-cd-back">${esc(I18n.T('Back to the shelf'))}</button></div></div>
      <div class="dig-cdview-info"><h3>${esc(a.title)}</h3><p>${esc(a.artist)}</p><p class="dig-cdview-mins">${esc(I18n.Tf('{0} min listened', a.minutes.toLocaleString()))}${a.tier ? ` · ${esc(I18n.T(TIER_NAME[a.tier]))}` : ''}</p><div class="dig-cdview-tracks">${esc(I18n.T('Loading…'))}</div><div class="dig-cdview-wiki"></div></div>`;
    overlay.querySelector('.dig-col-panel').appendChild(el);
    overlay.querySelector('.dig-col-panel').classList.add('viewing');
    const state = { flip: 0, target: 0, alive: true };
    viewer = { el, dispose: () => { state.alive = false; } };
    el.querySelector('.dig-cd-back').addEventListener('click', closeViewer);
    el.querySelector('.dig-cd-flip').addEventListener('click', () => { state.target += Math.PI; });

    const infoP = albumInfo(a);
    infoP.then((info) => {
      if (!state.alive) return;
      const box = el.querySelector('.dig-cdview-tracks');
      box.innerHTML = info.tracks.length ? `<ol>${info.tracks.map((t) => `<li><span>${esc(t.title)}</span><small>${esc(mmss(t.duration))}</small></li>`).join('')}</ol>` : `<p>${esc(I18n.T('Tracklist not found'))}</p>`;
      const w = el.querySelector('.dig-cdview-wiki');
      if (info.wiki) {
        w.innerHTML = `<button type="button" class="btn-outline-pill">${esc(I18n.T('Read on Wikipedia'))}</button>`;
        w.firstChild.addEventListener('click', () => { if (window.electronAPI && window.electronAPI.openExternal) window.electronAPI.openExternal(info.wiki); else window.open(info.wiki, '_blank'); });
      }
    });

    try { await loadThree(); } catch (e) { el.querySelector('.dig-cdview-3d').textContent = I18n.T("Couldn't load the 3D view"); return; }
    if (!state.alive) return;
    const THREE = window.THREE, { OrbitControls, RoundedBoxGeometry, RoomEnvironment } = window.THREE_ADDONS;
    const mount = el.querySelector('.dig-cdview-3d');
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch (e) { mount.textContent = I18n.T("This device can't show 3D"); return; }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    mount.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    camera.position.set(0.4, 0.3, 4.2);
    scene.add(new THREE.AmbientLight(0xffffff, 0.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(2, 3, 4); scene.add(sun);

    // a jewel case: clear plastic shell, the cover behind its front, the back insert behind its back
    const CW = 1.42, CH = 1.25, CT = 0.1;
    const caseG = new THREE.Group();
    const shell = new THREE.Mesh(new RoundedBoxGeometry(CW, CH, CT, 4, 0.02), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.22, clearcoat: 1, side: THREE.DoubleSide }));
    caseG.add(shell);
    const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.1, CH, CT * 1.02), new THREE.MeshStandardMaterial({ color: 0x111418, roughness: 0.5 }));
    hinge.position.x = -CW / 2 + 0.05; caseG.add(hinge);
    const loader = new THREE.TextureLoader();
    const frontMat = new THREE.MeshStandardMaterial({ color: 0x1b2a45, roughness: 0.55 });
    const front = new THREE.Mesh(new THREE.PlaneGeometry(CH - 0.04, CH - 0.04), frontMat);
    // on the shell's outside: the clear plastic in front of it only dulled the cover
    front.position.set(0.05, 0, CT / 2 + 0.002); caseG.add(front);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.006, 96), new THREE.MeshStandardMaterial({ color: 0xd9dde4, metalness: 0.9, roughness: 0.15 }));
    disc.rotation.x = Math.PI / 2; disc.position.set(0.05, 0, 0); caseG.add(disc);
    const backMat = new THREE.MeshStandardMaterial({ color: 0x0B1E3F, roughness: 0.6 });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(CW - 0.02, CH - 0.04), backMat);
    back.rotation.y = Math.PI; back.position.z = -CT / 2 - 0.002; caseG.add(back);
    scene.add(caseG);
    const setTex = (mat, tex) => { tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; mat.map = tex; mat.color.set(0xffffff); mat.needsUpdate = true; };
    // the cover, in its earned finish; as bytes first so WebGL may read it (the phone's fetch has no CORS)
    const asBlob = async (url) => { try { return URL.createObjectURL(await (await fetch(url)).blob()); } catch (e) { return url; } };
    const plainCover = asBlob(a.cover);
    (async () => {
      let src = await plainCover;
      if (a.tier) src = await tint(src, a.tier);
      loader.load(src, (t) => { if (state.alive) setTex(frontMat, t); });
    })();
    (async () => {
      const scan = await officialBack(a);
      if (scan && state.alive) {
        const ok = await new Promise(async (resolve) => loader.load(await asBlob(scan), (t) => { if (state.alive) setTex(backMat, t); resolve(true); }, undefined, () => resolve(false)));
        if (ok) return;
      }
      const [info, rgb] = await Promise.all([infoP, plainCover.then(coverColour)]);
      if (state.alive) setTex(backMat, new THREE.CanvasTexture(backPicture(a, info, rgb)));
    })();

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.enableDamping = true;
    controls.minDistance = 2.6; controls.maxDistance = 6;
    controls.autoRotate = true; controls.autoRotateSpeed = 1.2;
    controls.addEventListener('start', () => { controls.autoRotate = false; });
    const size = () => { const r = mount.getBoundingClientRect(); const w = Math.max(1, r.width), h = Math.max(1, r.height); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
    const ro = new ResizeObserver(size); ro.observe(mount); size();
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) controls.autoRotate = false;
    const loop = () => {
      if (!state.alive) return;
      state.flip += (state.target - state.flip) * (reduce ? 1 : 0.12);
      caseG.rotation.y = state.flip;
      controls.update();
      renderer.render(scene, camera);
      requestAnimationFrame(loop);
    };
    loop();
    viewer.dispose = () => {
      state.alive = false;
      ro.disconnect();
      controls.dispose();
      scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } });
      pmrem.dispose();
      renderer.dispose();
    };
  }

  window.addEventListener('muriel:track', () => setTimeout(dressNowPlaying, 0));
  setTimeout(() => check(true), 4000);
  setInterval(() => { if (!document.hidden) check(true); }, 60e3);

  window.MurielCollection = { open, close, albums: () => cache, tierOfTrack, tint, refresh: () => check(true) };
})();
