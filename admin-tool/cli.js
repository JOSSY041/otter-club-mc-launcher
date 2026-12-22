#!/usr/bin/env node
/*
 * OTTER CLUB — admin-tool CLI
 * 모드팩 폴더를 스캔해 SHA-256 해시가 계산된 manifest.json + dist-modpack/ 구조를 만든다.
 *
 * 사용 예:
 *   node admin-tool/cli.js --src "C:\OTTER-CLUB-modpack" --out "dist-modpack" --zip "dist-modpack.zip" \
 *     --config "admin-tool/pack-options.json"
 *
 * 옵션 파일(pack-options.json) 예:
 *   { "name": "OTTER CLUB 코블몬", "mcVersion": "1.21.1", "loader": "fabric", "loaderVersion": "0.16.10",
 *     "serverHost": "mc.otterclub.kr", "serverPort": 25565,
 *     "baseUrl": "files", "notice": "공지...", "news": [ ... ] }
 */

'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const MB = require('./manifest-builder.js');

const FLAG_TO_OPTION = {
  '--name': 'name',
  '--id': 'id',
  '--pack-version': 'packVersion',
  '--mc': 'mcVersion',
  '--loader': 'loader',
  '--loader-version': 'loaderVersion',
  '--host': 'serverHost',
  '--port': 'serverPort',
  '--server-name': 'serverName',
  '--server-desc': 'serverDescription',
  '--base-url': 'baseUrl',
  '--notice': 'notice',
  '--java': 'javaVersion',
  '--src': 'src',
  '--out': 'out',
  '--zip': 'zip',
  '--config': 'config'
};

function printHelp() {
  console.log(`OTTER CLUB manifest-builder CLI v${MB.BUILDER_VERSION}

사용법:
  node admin-tool/cli.js --src <모드팩폴더> --out <dist-modpack폴더> [--zip <zip파일>] [--config <옵션.json>]
                         [--name <이름>] [--mc <마크버전>] [--loader fabric|forge|neoforge|vanilla]
                         [--loader-version <로더버전>] [--host <서버주소>] [--port <포트>]
                         [--base-url <files>] [--notice "공지 문구"] [--java 21]

모드팩 폴더 안에는 mods/ · config/ · resourcepacks/ · shaderpacks/ 가 있으면 됩니다.
결과물: <out>/manifest.json, <out>/files/… (+ --zip 지정 시 dist-modpack.zip)`);
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
      continue;
    }
    const eq = arg.indexOf('=');
    const key = eq >= 0 ? arg.slice(0, eq) : arg;
    const val = eq >= 0 ? arg.slice(eq + 1) : argv[++i];
    const mapped = FLAG_TO_OPTION[key];
    if (!mapped) throw new Error(`알 수 없는 옵션: ${key}`);
    opts[mapped] = val;
  }
  return opts;
}

async function listFilesRecursive(root, relDir = '') {
  const dir = path.join(root, relDir);
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const ent of entries) {
    const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      out.push(...(await listFilesRecursive(root, rel)));
    } else if (ent.isFile()) {
      if (MB.isIgnoredPath(rel)) continue;
      out.push(rel);
    }
  }
  return out;
}

async function main() {
  const argv = process.argv.slice(2);
  const flags = parseArgs(argv);
  if (flags.help || argv.length === 0) {
    printHelp();
    process.exit(0);
  }
  if (!flags.src) throw new Error('--src <모드팩폴더> 가 필요합니다.');
  if (!flags.out) throw new Error('--out <dist-modpack폴더> 가 필요합니다.');

  let options = {};
  if (flags.config) {
    options = JSON.parse(await fsp.readFile(flags.config, 'utf8'));
  }
  for (const [mapped, value] of Object.entries(flags)) {
    if (mapped === 'src' || mapped === 'out' || mapped === 'zip' || mapped === 'config') continue;
    options[mapped] = mapped === 'serverPort' || mapped === 'javaVersion' ? Number(value) : value;
  }
  // CLI 인자 중 options 로 들어가면 안 되는 값 정리
  options.managedDirs = options.managedDirs || MB.MANAGED_DIRS;

  const srcRoot = path.resolve(flags.src);
  const managed = options.managedDirs.map((d) => d.toLowerCase());
  const allFiles = [];
  for (const dir of options.managedDirs) {
    const files = await listFilesRecursive(srcRoot, dir);
    for (const rel of files) allFiles.push(rel);
  }
  // managedDirs 폴더가 아예 없는 경우: 폴더 안 전체에서 mods/config/... 를 찾기 위해 top-level 폴더를 그대로 스캔
  if (allFiles.length === 0) {
    const top = await listFilesRecursive(srcRoot, '');
    for (const rel of top) {
      const topName = rel.split('/')[0].toLowerCase();
      if (managed.includes(topName)) allFiles.push(rel);
    }
  }
  if (allFiles.length === 0) {
    throw new Error(`모드팩 폴더(${srcRoot})에서 mods/ · config/ · resourcepacks/ · shaderpacks/ 파일을 찾지 못했습니다.`);
  }

  const entries = [];
  for (const rel of allFiles) {
    const data = new Uint8Array(await fsp.readFile(path.join(srcRoot, ...rel.split('/'))));
    entries.push({ path: rel, data });
  }

  const { manifest, files } = await MB.buildFromData(entries, options);

  const outRoot = path.resolve(flags.out);
  await fsp.rm(outRoot, { recursive: true, force: true });
  await fsp.mkdir(outRoot, { recursive: true });
  await fsp.writeFile(path.join(outRoot, 'manifest.json'), MB.formatManifest(manifest), 'utf8');
  for (const f of files) {
    const dest = path.join(outRoot, 'files', ...f.path.split('/'));
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, f.data);
  }
  await fsp.writeFile(path.join(outRoot, 'README-UPLOAD.md'), MB.buildUploadGuide(manifest), 'utf8');

  console.log(`✔ manifest.json 생성: ${path.join(outRoot, 'manifest.json')}`);
  console.log(`  - 이름: ${manifest.name} (${manifest.id})`);
  console.log(`  - 버전: Minecraft ${manifest.minecraft.version} / ${manifest.minecraft.loader} ${manifest.minecraft.loaderVersion || ''}`);
  console.log(`  - 서버: ${manifest.server.host}:${manifest.server.port}`);
  console.log(`  - 파일: ${files.length}개, ${(files.reduce((s, f) => s + f.size, 0) / 1024 / 1024).toFixed(2)} MB`);
  for (const f of files) {
    console.log(`    [${f.category}] ${f.path}  ${(f.size / 1024).toFixed(1)} KB  ${f.sha256.slice(0, 12)}…`);
  }

  if (flags.zip) {
    const zipEntries = MB.buildDistEntries(manifest, files).map((e) => ({
      path: 'dist-modpack/' + e.path,
      data: e.data
    }));
    const zipBytes = MB.makeZip(zipEntries);
    await fsp.mkdir(path.dirname(path.resolve(flags.zip)), { recursive: true });
    await fsp.writeFile(path.resolve(flags.zip), zipBytes);
    console.log(`✔ ZIP 생성: ${path.resolve(flags.zip)} (${(zipBytes.length / 1024 / 1024).toFixed(2)} MB)`);
  }
}

main().catch((err) => {
  console.error('✘ 오류:', err && err.message ? err.message : err);
  process.exit(1);
});
