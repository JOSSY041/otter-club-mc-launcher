/*
 * OTTER CLUB — manifest-builder.js
 * 브라우저(admin-tool/index.html)와 Node CLI(admin-tool/cli.js)에서 함께 쓰는 UMD 모듈.
 *
 *  - SHA-256 (WebCrypto 우선, 없으면 순수 JS 폴백)
 *  - 모드팩 파일 목록 → manifest.json 생성 (해시·크기·상대경로 자동 계산)
 *  - dist-modpack 구조(manifest.json + files/...) + ZIP 생성 (무압축 store 방식)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OtterManifestBuilder = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var BUILDER_VERSION = '1.0.0';
  var MANAGED_DIRS = ['mods', 'config', 'resourcepacks', 'shaderpacks'];
  var LOADERS = ['fabric', 'forge', 'neoforge', 'vanilla'];
  var CATEGORY_ORDER = { mod: 0, config: 1, resourcepack: 2, shaderpack: 3, other: 4 };

  // ---------------------------------------------------------------- SHA-256
  var K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  function rotr(x, n) {
    return ((x >>> n) | (x << (32 - n))) >>> 0;
  }

  function toBytes(data) {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (typeof data === 'string') {
      return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(data) : Buffer.from(data, 'utf8');
    }
    return new Uint8Array(data);
  }

  function bytesToHex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += (bytes[i] & 0xff).toString(16).padStart(2, '0');
    return out;
  }

  /** 순수 JS SHA-256 (WebCrypto 를 못 쓰는 환경/file:// 대비) */
  function sha256BytesFallback(input) {
    var data = toBytes(input);
    var len = data.length;
    var paddedLen = ((len + 9 + 63) >> 6) << 6;
    var padded = new Uint8Array(paddedLen);
    padded.set(data);
    padded[len] = 0x80;
    var dv = new DataView(padded.buffer);
    var bitLen = len * 8;
    dv.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000));
    dv.setUint32(paddedLen - 4, bitLen >>> 0);

    var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    var h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    var w = new Uint32Array(64);

    for (var off = 0; off < paddedLen; off += 64) {
      var i;
      for (i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
      for (i = 16; i < 64; i++) {
        var s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        var s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (i = 0; i < 64; i++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + temp1) >>> 0; d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    return [h0, h1, h2, h3, h4, h5, h6, h7].map(function (x) { return x.toString(16).padStart(8, '0'); }).join('');
  }

  /** SHA-256 hex. WebCrypto(subtle) 가 있으면 쓰고, 없으면 순수 JS 로 계산한다. */
  async function sha256Hex(data) {
    var bytes = toBytes(data);
    var subtle = typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle;
    if (subtle && typeof subtle.digest === 'function') {
      try {
        var digest = await subtle.digest('SHA-256', bytes);
        return bytesToHex(new Uint8Array(digest));
      } catch (e) {
        /* insecure context 등 → 폴백 */
      }
    }
    return sha256BytesFallback(bytes);
  }

  // ---------------------------------------------------------------- 경로 유틸
  function stripCommonRoot(paths) {
    if (!paths.length) return paths;
    var withSlash = paths.filter(function (p) { return p.indexOf('/') >= 0; });
    if (withSlash.length === 0) return paths;
    var first = paths[0].split('/')[0];
    var allShare = paths.every(function (p) { return p.indexOf('/') >= 0 && p.split('/')[0] === first; });
    // 모든 경로가 같은 최상위 폴더(webkitRelativePath 의 폴더명)를 공유하면 그 폴더를 벗긴다.
    if (!allShare) return paths;
    // 그런데 그 최상위 이름이 managedDir 중 하나라면 벗기지 않는다 (예: 사용자가 mods 폴더를 바로 선택한 경우)
    if (MANAGED_DIRS.indexOf(first.toLowerCase()) >= 0) return paths;
    return paths.map(function (p) { return p.slice(first.length + 1); });
  }

  function normalizePath(input) {
    var p = String(input).replace(/\\/g, '/').trim();
    while (p.indexOf('./') === 0) p = p.slice(2);
    p = p.replace(/\/{2,}/g, '/');
    if (p.charAt(0) === '/') throw new Error('절대 경로는 사용할 수 없습니다: ' + input);
    var segs = p.split('/').filter(function (s) { return s.length > 0 && s !== '.'; });
    if (segs.some(function (s) { return s === '..'; })) throw new Error('안전하지 않은 경로입니다: ' + input);
    return segs.join('/');
  }

  function isIgnoredPath(path) {
    var base = path.split('/').pop() || '';
    var lower = base.toLowerCase();
    if (base.charAt(0) === '.' || lower === 'thumbs.db' || lower === 'desktop.ini') return true;
    if (lower.endsWith('.part') || lower.endsWith('.tmp')) return true;
    return false;
  }

  function categorize(path) {
    var top = path.split('/')[0].toLowerCase();
    if (top === 'mods') return 'mod';
    if (top === 'config') return 'config';
    if (top === 'resourcepacks') return 'resourcepack';
    if (top === 'shaderpacks') return 'shaderpack';
    return 'other';
  }

  function slugify(input) {
    var s = String(input || '').trim().toLowerCase().replace(/[^a-z0-9가-힣]+/g, '-').replace(/^-+|-+$/g, '');
    return s || 'otter-club-pack';
  }

  /**
   * 파일 엔트리 목록을 모드팩 기준 경로로 정리한다.
   * entries: [{path, data}] — path 는 "myPack/mods/a.jar" 또는 "mods/a.jar" 모두 가능.
   */
  function prepareEntries(entries, options) {
    options = options || {};
    var managedDirs = (options.managedDirs || MANAGED_DIRS).map(function (d) { return String(d).toLowerCase(); });
    var rawPaths = entries.map(function (e) { return String(e.path).replace(/\\/g, '/'); });
    var stripped = options.stripRoot === false ? rawPaths : stripCommonRoot(rawPaths);
    var out = [];
    var seen = {};
    for (var i = 0; i < entries.length; i++) {
      var p;
      try { p = normalizePath(stripped[i]); } catch (e) { continue; }
      if (!p || isIgnoredPath(p)) continue;
      var top = p.split('/')[0].toLowerCase();
      if (managedDirs.indexOf(top) < 0) continue; // mods/config/resourcepacks/shaderpacks 만 수집
      var key = p.toLowerCase();
      if (seen[key]) throw new Error('중복 경로: ' + p);
      seen[key] = true;
      out.push({ path: p, data: entries[i].data });
    }
    return out;
  }

  // ---------------------------------------------------------------- manifest 생성
  function buildManifest(options, hashedFiles) {
    options = options || {};
    var loader = String(options.loader || 'fabric').toLowerCase();
    if (LOADERS.indexOf(loader) < 0) throw new Error('지원하지 않는 로더: ' + options.loader);
    if (!options.mcVersion) throw new Error('마인크래프트 버전(mcVersion)을 입력해 주세요.');
    if (!options.serverHost) throw new Error('서버 주소(serverHost)를 입력해 주세요.');
    if (loader !== 'vanilla' && !options.loaderVersion) throw new Error(loader + ' 로더 버전(loaderVersion)을 입력해 주세요.');

    var files = (hashedFiles || []).map(function (f) {
      var path = normalizePath(f.path);
      return {
        path: path,
        sha256: String(f.sha256).toLowerCase(),
        size: Number(f.size),
        category: f.category || categorize(path)
      };
    });
    files.sort(function (a, b) {
      var ca = CATEGORY_ORDER[a.category] === undefined ? 9 : CATEGORY_ORDER[a.category];
      var cb = CATEGORY_ORDER[b.category] === undefined ? 9 : CATEGORY_ORDER[b.category];
      if (ca !== cb) return ca - cb;
      return a.path.localeCompare(b.path);
    });

    var name = String(options.name || 'OTTER CLUB').trim() || 'OTTER CLUB';
    var port = options.serverPort === undefined || options.serverPort === null || options.serverPort === ''
      ? 25565 : Number(options.serverPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('서버 포트는 1~65535 사이여야 합니다.');

    var manifest = {
      schemaVersion: 1,
      name: name,
      id: options.id ? String(options.id) : slugify(name),
      version: String(options.packVersion || options.version || '1.0.0'),
      updatedAt: options.updatedAt || new Date().toISOString(),
      minecraft: {
        version: String(options.mcVersion),
        loader: loader
      },
      server: {
        host: String(options.serverHost).trim(),
        port: port,
        name: String(options.serverName || name + ' 시참 서버').trim()
      },
      files: {
        baseUrl: options.baseUrl ? String(options.baseUrl) : 'files',
        items: files
      },
      managedDirs: (options.managedDirs || MANAGED_DIRS).slice(),
      delete: [],
      news: [],
      notice: ''
    };

    if (loader !== 'vanilla') manifest.minecraft.loaderVersion = String(options.loaderVersion).trim();
    if (options.javaVersion) manifest.minecraft.javaVersion = Number(options.javaVersion);
    if (options.serverDescription) manifest.server.description = String(options.serverDescription);

    if (options.notice) manifest.notice = String(options.notice).trim();

    var newsInput = options.news;
    if (typeof newsInput === 'string' && newsInput.trim()) {
      try { newsInput = JSON.parse(newsInput); } catch (e) { throw new Error('news 는 JSON 배열이어야 합니다.'); }
    }
    if (Array.isArray(newsInput)) {
      manifest.news = newsInput.filter(function (n) { return n && n.title; }).map(function (n, idx) {
        return {
          id: n.id || 'news-' + (idx + 1),
          title: String(n.title),
          body: n.body === undefined ? '' : String(n.body),
          date: n.date || new Date().toISOString().slice(0, 10),
          tag: n.tag || '공지',
          pinned: Boolean(n.pinned)
        };
      });
    }

    if (Array.isArray(options.deletePaths) && options.deletePaths.length) {
      manifest.delete = options.deletePaths.map(function (p) { return normalizePath(p); });
    }
    if (Array.isArray(options.jvmArgs) && options.jvmArgs.length) manifest.launch = { jvmArgs: options.jvmArgs.map(String) };
    if (Array.isArray(options.gameArgs) && options.gameArgs.length) {
      manifest.launch = manifest.launch || {};
      manifest.launch.gameArgs = options.gameArgs.map(String);
    }
    return manifest;
  }

  /**
   * 파일 데이터와 함께 manifest 를 만든다.
   * dataEntries: [{path, data: Uint8Array|ArrayBuffer}]
   * → {manifest, files:[{path, data, sha256, size, category}]}
   */
  async function buildFromData(dataEntries, options) {
    var prepared = prepareEntries(dataEntries, options);
    var files = [];
    for (var i = 0; i < prepared.length; i++) {
      var bytes = toBytes(prepared[i].data);
      var hash = await sha256Hex(bytes);
      files.push({
        path: prepared[i].path,
        data: bytes,
        sha256: hash,
        size: bytes.byteLength,
        category: categorize(prepared[i].path)
      });
    }
    files.sort(function (a, b) {
      var ca = CATEGORY_ORDER[a.category] === undefined ? 9 : CATEGORY_ORDER[a.category];
      var cb = CATEGORY_ORDER[b.category] === undefined ? 9 : CATEGORY_ORDER[b.category];
      if (ca !== cb) return ca - cb;
      return a.path.localeCompare(b.path);
    });
    var manifest = buildManifest(options, files);
    return { manifest: manifest, files: files };
  }

  function formatManifest(manifest) {
    return JSON.stringify(manifest, null, 2) + '\n';
  }

  /** dist-modpack 폴더 구조: manifest.json + files/<경로> */
  function buildDistEntries(manifest, files) {
    var entries = [
      { path: 'manifest.json', data: toBytes(formatManifest(manifest)) }
    ];
    for (var i = 0; i < files.length; i++) {
      entries.push({ path: 'files/' + files[i].path, data: toBytes(files[i].data) });
    }
    return entries;
  }

  // ---------------------------------------------------------------- ZIP (store, no compression)
  var CRC_TABLE = (function () {
    var table = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? (0xedb88320 ^ (c >>> 1)) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    var crc = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function dosDateTime(date) {
    var d = date || new Date();
    var year = Math.max(1980, d.getFullYear());
    var time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
    var day = (((year - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
    return { time: time, date: day };
  }

  /**
   * entries: [{path: 'dist-modpack/mods/a.jar', data: Uint8Array}]
   * 반환: Uint8Array (ZIP 파일 전체)
   */
  function makeZip(entries, options) {
    options = options || {};
    var encoder = new TextEncoder();
    var dt = dosDateTime(options.date || new Date());
    var chunks = [];
    var central = [];
    var offset = 0;

    for (var i = 0; i < entries.length; i++) {
      var nameBytes = encoder.encode(entries[i].path.replace(/\\/g, '/'));
      var data = toBytes(entries[i].data);
      var crc = crc32(data);
      var local = new Uint8Array(30 + nameBytes.length);
      var lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);          // version needed
      lv.setUint16(6, 0x0800, true);      // UTF-8 flag
      lv.setUint16(8, 0, true);           // method: store
      lv.setUint16(10, dt.time, true);
      lv.setUint16(12, dt.date, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      local.set(nameBytes, 30);
      chunks.push(local, data);

      var cd = new Uint8Array(46 + nameBytes.length);
      var cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);          // version made by
      cv.setUint16(6, 20, true);          // version needed
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dt.time, true);
      cv.setUint16(14, dt.date, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);          // extra len
      cv.setUint16(32, 0, true);          // comment len
      cv.setUint16(34, 0, true);          // disk number
      cv.setUint16(36, 0, true);          // internal attrs
      cv.setUint32(38, 0, true);          // external attrs
      cv.setUint32(42, offset, true);     // local header offset
      cd.set(nameBytes, 46);
      central.push(cd);

      offset += local.length + data.length;
    }

    var centralSize = central.reduce(function (s, c) { return s + c.length; }, 0);
    var end = new Uint8Array(22);
    var ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    var total = offset + centralSize + end.length;
    var out = new Uint8Array(total);
    var pos = 0;
    for (var c = 0; c < chunks.length; c++) { out.set(chunks[c], pos); pos += chunks[c].length; }
    for (var d = 0; d < central.length; d++) { out.set(central[d], pos); pos += central[d].length; }
    out.set(end, pos);
    return out;
  }

  /** README/배포용 안내 텍스트 */
  function buildUploadGuide(manifest) {
    return [
      '# dist-modpack 업로드 안내',
      '',
      '1. 이 폴더 전체(manifest.json + files/)를 GitHub 저장소 루트의 dist-modpack/ 에 올리세요.',
      '2. 매니페스트 주소 예시:',
      '   - GitHub Pages: https://<아이디>.github.io/<저장소>/dist-modpack/manifest.json',
      '   - raw.githubusercontent.com: https://raw.githubusercontent.com/<아이디>/<저장소>/main/dist-modpack/manifest.json',
      '3. config/launcher.config.json 의 manifestUrl 을 위 주소로 바꾸면 끝!',
      '',
      '- 서버: ' + (manifest.server ? manifest.server.host + ':' + manifest.server.port : '(없음)'),
      '- 버전: MC ' + manifest.minecraft.version + ' / ' + manifest.minecraft.loader +
        (manifest.minecraft.loaderVersion ? ' ' + manifest.minecraft.loaderVersion : ''),
      '- 파일 수: ' + manifest.files.items.length + '개',
      ''
    ].join('\n');
  }

  return {
    BUILDER_VERSION: BUILDER_VERSION,
    MANAGED_DIRS: MANAGED_DIRS,
    LOADERS: LOADERS,
    sha256Hex: sha256Hex,
    sha256BytesFallback: sha256BytesFallback,
    toBytes: toBytes,
    bytesToHex: bytesToHex,
    normalizePath: normalizePath,
    isIgnoredPath: isIgnoredPath,
    categorize: categorize,
    slugify: slugify,
    stripCommonRoot: stripCommonRoot,
    prepareEntries: prepareEntries,
    buildManifest: buildManifest,
    buildFromData: buildFromData,
    formatManifest: formatManifest,
    buildDistEntries: buildDistEntries,
    crc32: crc32,
    makeZip: makeZip,
    buildUploadGuide: buildUploadGuide
  };
});
