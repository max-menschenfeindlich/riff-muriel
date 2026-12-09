// Muriel+: your own playlist covers. An image button in the playlist header picks a picture (kept in the
// playlist as a small JPEG, so it syncs and travels with a shared playlist), the button next to it takes the
// cover off again. Also gives profiles.js the same picture shrinking for profile photos (MurielImage.fit).
(() => {
  // a picked image as a square data URL (JPEG, or WebP/PNG with its transparency), at most `size` pixels a side (center-cropped)
  function fit(file, size = 512, quality = 0.82) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\//.test(file.type || '')) { reject(new Error('not an image')); return; }
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const side = Math.min(img.naturalWidth, img.naturalHeight);
          if (!side) throw new Error('empty image');
          const out = Math.min(size, side);
          const c = document.createElement('canvas');
          c.width = c.height = out;
          c.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, out, out);
          // Dig: a PNG/WebP/GIF keeps its transparency (WebP, or PNG where WebP can't be made); a photo stays JPEG
          if (!/^image\/(png|webp|gif)$/i.test(file.type)) { resolve(c.toDataURL('image/jpeg', quality)); return; }
          const webp = c.toDataURL('image/webp', quality);
          let url = webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/png');
          if (url.length > 290e3 && out > 128) { // a big PNG: half the size still fits storage and sync
            const h = document.createElement('canvas');
            h.width = h.height = Math.round(out / 2);
            h.getContext('2d').drawImage(c, 0, 0, h.width, h.height);
            url = url.startsWith('data:image/webp') ? h.toDataURL('image/webp', quality) : h.toDataURL('image/png');
          }
          resolve(url);
        } catch (e) { reject(e); } finally { URL.revokeObjectURL(url); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable image')); };
      img.src = url;
    });
  }
  // opens the file picker and resolves with the picked file (or null)
  function pick() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.onchange = () => resolve(input.files && input.files[0] ? input.files[0] : null);
      input.click();
    });
  }
  window.MurielImage = { fit, pick };

  const I18n = window.MurielI18n || { T: (s) => s, Tm: (s) => s };
  const IMG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/></svg>';
  const NO_IMG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15V5a2 2 0 0 0-2-2H9"/><path d="M3 7v12a2 2 0 0 0 2 2h12"/><path d="m2 2 20 20"/><path d="m21 15-3-3"/><path d="M14.5 14.5 5 21"/></svg>';

  // changes one playlist in storage and lets the app redraw it (sync.js and friends.js see the write too)
  function editPlaylist(id, change) {
    let list;
    try { list = JSON.parse(localStorage.getItem('devsize_playlists') || '[]'); } catch (e) { return false; }
    const pl = Array.isArray(list) && list.find((p) => p && p.id === id);
    if (!pl) return false;
    change(pl);
    try { localStorage.setItem('devsize_playlists', JSON.stringify(list)); } catch (e) { toast(I18n.Tm('Could not save: the storage is full'), 'error'); return false; }
    try { window.MurielCore.reloadFromStorage(['devsize_playlists']); } catch (e) {}
    return true;
  }
  const toast = (m, kind) => { try { window.MurielCore.toast(m, kind || 'info'); } catch (e) {} };
  const currentId = () => window.MurielCore && window.MurielCore.state.currentPlaylistId;

  let btnSet = null, btnClear = null;
  function mount() {
    const anchor = document.getElementById('btn-rename-playlist');
    if (!anchor || btnSet) return;
    btnSet = document.createElement('button');
    btnSet.className = 'btn-icon-pill';
    btnSet.id = 'btn-cover-playlist';
    btnSet.title = I18n.T('Change cover');
    btnSet.setAttribute('aria-label', btnSet.title);
    btnSet.innerHTML = IMG;
    btnClear = document.createElement('button');
    btnClear.className = 'btn-icon-pill hidden';
    btnClear.id = 'btn-cover-playlist-clear';
    btnClear.title = I18n.T('Remove cover');
    btnClear.setAttribute('aria-label', btnClear.title);
    btnClear.innerHTML = NO_IMG;
    anchor.after(btnSet, btnClear);
    btnSet.addEventListener('click', async () => {
      const id = currentId();
      const file = id && await pick();
      if (!file) return;
      let cover;
      try { cover = await fit(file); } catch (e) { toast(I18n.Tm("Couldn't open that image"), 'error'); return; }
      if (editPlaylist(id, (pl) => { pl.cover = cover; })) toast(I18n.Tm('Cover updated'));
    });
    btnClear.addEventListener('click', () => {
      const id = currentId();
      if (id && editPlaylist(id, (pl) => { delete pl.cover; })) toast(I18n.Tm('Cover removed'));
    });
  }
  window.addEventListener('muriel:playlist-open', (e) => {
    mount();
    if (btnClear) btnClear.classList.toggle('hidden', !(e.detail && e.detail.cover));
  });
  if (window.MurielCore) mount(); else window.addEventListener('muriel:ready', mount, { once: true });
})();
