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
  function draw() {
    if (!overlay) return;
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
    overlay.innerHTML = `<div class="dig-col-panel"><div class="dig-col-head"><h2>${esc(I18n.T('Collection'))}</h2><button type="button" class="btn-icon-pill dig-col-close" aria-label="${esc(I18n.T('Close'))}">✕</button></div><div class="dig-col-body"></div></div>`;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', (e) => { if (e.target === overlay || e.target.closest('.dig-col-close')) close(); });
    document.addEventListener('keydown', onKey);
    draw();
    overlay.querySelector('.dig-col-close').focus();
  }
  function close() {
    if (!overlay) return;
    overlay.remove();
    overlay = null;
    document.removeEventListener('keydown', onKey);
  }
  const onKey = (e) => { if (e.key === 'Escape') close(); };

  window.addEventListener('muriel:track', () => setTimeout(dressNowPlaying, 0));
  setTimeout(() => check(true), 4000);
  setInterval(() => { if (!document.hidden) check(true); }, 60e3);

  window.MurielCollection = { open, close, albums: () => cache, tierOfTrack, tint, refresh: () => check(true) };
})();
