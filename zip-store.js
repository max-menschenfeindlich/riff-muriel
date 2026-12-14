// Dig: a plain ZIP (stored, no compression: songs are compressed already) for the archive of your files.
// makeZip -> Blob in the browser (Uint8Array chunks in Node), readZip reads the archives it makes (and any
// stored-only zip). Browser global window.ZipStore; CommonJS for tests.
(function (root) {
  'use strict';
  const TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  const enc = (s) => new TextEncoder().encode(s);

  // entries: [{ name, data: Uint8Array }]
  function makeZipParts(entries) {
    const parts = [], central = [];
    let offset = 0;
    for (const e of entries) {
      const name = enc(e.name), data = e.data, crc = crc32(data);
      const head = new DataView(new ArrayBuffer(30));
      head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true); // UTF-8 names
      head.setUint16(8, 0, true); head.setUint32(14, crc, true); head.setUint32(18, data.length, true); head.setUint32(22, data.length, true);
      head.setUint16(26, name.length, true);
      parts.push(new Uint8Array(head.buffer), name, data);
      const cd = new DataView(new ArrayBuffer(46));
      cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true);
      cd.setUint32(16, crc, true); cd.setUint32(20, data.length, true); cd.setUint32(24, data.length, true);
      cd.setUint16(28, name.length, true); cd.setUint32(42, offset, true);
      central.push(new Uint8Array(cd.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((n, p) => n + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    if (offset > 0xffffffff) throw new Error('archive over 4 GB');
    return [...parts, ...central, new Uint8Array(end.buffer)];
  }
  function makeZip(entries) {
    const parts = makeZipParts(entries);
    return typeof Blob !== 'undefined' ? new Blob(parts, { type: 'application/zip' }) : parts;
  }

  // -> [{ name, data: Uint8Array }] (stored entries; a compressed one throws)
  function readZip(buffer) {
    const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let e = u8.length - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('not a zip file');
    const count = dv.getUint16(e + 10, true);
    let p = dv.getUint32(e + 16, true);
    const dec = new TextDecoder();
    const out = [];
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('broken zip file');
      const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true);
      const nameLen = dv.getUint16(p + 28, true), extra = dv.getUint16(p + 30, true), comment = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
      p += 46 + nameLen + extra + comment;
      if (name.endsWith('/')) continue;
      if (method !== 0) throw new Error(`"${name}" is compressed: only Dig archives can be imported`);
      const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      out.push({ name, data: u8.subarray(start, start + size) });
    }
    return out;
  }

  const api = { crc32, makeZip, makeZipParts, readZip };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ZipStore = api;
})(typeof window !== 'undefined' ? window : globalThis);
