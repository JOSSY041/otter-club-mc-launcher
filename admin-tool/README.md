# admin-tool — 방송인용 모드팩 → manifest.json 빌더

## 1) 로컬 웹 빌더 (설치 불필요)

`index.html` 을 Chrome/Edge 에서 열고:

1. 모드팩 이름 · 마크 버전 · 로더 · 로더 버전 · 서버 주소/포트 · 공지 입력
2. 모드팩 폴더를 드래그하거나 클릭해서 선택 (`mods/`, `config/`, `resourcepacks/`, `shaderpacks/` 자동 수집)
3. 미리보기 확인 → **⬇ manifest.json** / **⬇ dist-modpack.zip** 다운로드

- 모든 해시 계산과 ZIP 생성은 브라우저 안에서만 일어나며 어떤 파일도 외부로 전송되지 않습니다.
- `✨ 예시 데이터 채우기` 버튼으로 샘플 결과를 미리 볼 수 있습니다.
- ZIP 은 `dist-modpack/manifest.json` + `dist-modpack/files/…` 구조로 만들어집니다.

## 2) CLI (Node.js 22+)

```bash
node admin-tool/cli.js --src "C:\OTTER-CLUB-modpack" --out dist-modpack --zip dist-modpack.zip \
  --name "OTTER CLUB 코블몬" --mc 1.21.1 --loader fabric --loader-version 0.16.10 \
  --host mc.otterclub.kr --port 25565 --notice "공지 문구"
```

옵션이 많으면 `--config pack-options.json` 으로 넘길 수 있습니다.

```json
{
  "name": "OTTER CLUB 코블몬",
  "id": "otter-club-cobblemon",
  "packVersion": "1.0.0",
  "mcVersion": "1.21.1",
  "loader": "fabric",
  "loaderVersion": "0.16.10",
  "serverHost": "mc.otterclub.kr",
  "serverPort": 25565,
  "serverName": "OTTER CLUB 시참 서버",
  "baseUrl": "files",
  "notice": "서버 주소나 모드가 바뀌면 런처를 다시 실행해 주세요.",
  "news": [
    { "title": "🎉 OTTER CLUB 시참 오픈!", "body": "런처에서 게임 시작만 누르세요.", "date": "2026-12-22", "tag": "공지", "pinned": true }
  ]
}
```

## 공용 모듈

`manifest-builder.js` 는 UMD 모듈로, 브라우저에서는 `window.OtterManifestBuilder`, Node 에서는 `require('./manifest-builder.js')` 로 사용합니다.

주요 함수: `sha256Hex`, `buildFromData`, `buildManifest`, `formatManifest`, `buildDistEntries`, `makeZip`, `buildUploadGuide`.
