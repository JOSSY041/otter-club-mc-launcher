# 🦦 OTTER CLUB 마인크래프트 시참 런처

방송인 **OTTER CLUB**이 시청자 참여(시참) 방송용으로 배포하는 **커스텀 마인크래프트 런처**입니다.
시청자는 실행 파일 하나만 설치하면 되고, 방송인은 `manifest.json` 한 장만 바꾸면
**모드·리소스팩·셰이더·서버 주소·공지**가 모든 시청자에게 자동 반영됩니다.

| 항목 | 내용 |
|---|---|
| 멀티 로더 | `manifest.json` 의 `minecraft.loader` 값만 바꾸면 **Fabric / Forge / NeoForge / Vanilla** 자동 설치·전환 |
| 자동 동기화 | 실행할 때마다 모든 모드팩 파일의 **SHA-256 해시를 비교**해 바뀐 파일만 다운로드, **구버전 파일은 자동 삭제** |
| 자동 접속 | 1.20+ 는 `--quickPlayMultiplayer host:port`, 1.19 이하는 `--server host --port port` 폴백 — **플레이 버튼 한 번으로 서버 접속** |
| 계정 | **Microsoft 정품 계정 OAuth(Device Code Flow)** + 개발/테스트용 오프라인 모드(명확히 구분) |
| Java | MC 버전에 맞는 **Java 17 / 21 / 25** 자동 감지, 없으면 **Adoptium 자동 다운로드** 또는 공식 링크 안내 |
| UI | 다크·퍼플·네온 톤 Electron 데스크톱 UI (서버 상태 SLP 핑, 공지 카드, RAM 슬라이더, 모드 목록, 로그, 무결성 재검사) |
| 방송인 툴 | `admin-tool/index.html` 로컬 웹 빌더 + `admin-tool/cli.js` CLI — 모드팩 폴더 → `manifest.json` + `dist-modpack.zip` |
| 배포 | GitHub 태그(`v*`) 푸시 → GitHub Actions 가 Windows 설치 파일(`.exe`) + 포터블 빌드 → GitHub Releases 자동 업로드 |
| 자동 업데이트 | `electron-updater` (GitHub Releases) |

---

## 📑 목차

1. [준비물](#1-준비물)
2. [1단계 — GitHub 저장소 만들기 (무료)](#2-1단계--github-저장소-만들기-무료)
3. [2단계 — 관리자 툴로 manifest.json 생성 & 업로드](#3-2단계--관리자-툴로-manifestjson-생성--업로드)
4. [3단계 — 태그 푸시로 .exe 자동 빌드 & 시청자 배포](#4-3단계--태그-푸시로-exe-자동-빌드--시청자-배포)
5. [4단계 — 이후 업데이트는 1분](#5-4단계--이후-업데이트는-1분)
6. [런처 설정 파일 (`config/launcher.config.json`)](#6-런처-설정-파일-configlauncherconfigjson)
7. [Microsoft 정품 로그인 설정 (Azure Client ID)](#7-microsoft-정품-로그인-설정-azure-client-id)
8. [manifest.json 스키마](#8-manifestjson-스키마)
9. [멀티 로더 동작 방식](#9-멀티-로더-동작-방식)
10. [시청자에게 안내할 내용](#10-시청자에게-안내할-내용)
11. [프로젝트 구조](#11-프로젝트-구조)
12. [개발자 가이드 (테스트·로컬 실행)](#12-개발자-가이드-테스트로컬-실행)
13. [문제 해결 FAQ](#13-문제-해결-faq)

---

## 1. 준비물

- GitHub 계정 (무료)
- Windows PC (방송용 PC에서 모드팩 폴더와 `config/launcher.config.json` 만지면 됩니다)
- 모드팩 폴더: `mods/`, `config/`, `resourcepacks/`, `shaderpacks/` 가 들어 있는 마크 인스턴스 폴더
- (Microsoft 정품 로그인을 쓸 경우) Azure Portal 무료 계정 — [7장](#7-microsoft-정품-로그인-설정-azure-client-id) 참고
- 로컬에서 직접 빌드해 보고 싶을 때만: [Node.js 22 LTS](https://nodejs.org)

> 💡 **전부 무료**입니다. GitHub 저장소·Actions·Pages·Releases 모두 무료 플랜 범위에서 동작합니다.
> 단, `electron-builder` 로 만든 서명 없는 `.exe` 는 Windows SmartScreen 에서 "알 수 없는 게시자" 경고가 뜰 수 있습니다(무료 코드 서명 인증서가 없는 경우). 시청자 안내 문구는 [10장](#10-시청자에게-안내할-내용)에 있습니다.

---

## 2. 1단계 — GitHub 저장소 만들기 (무료)

1. GitHub 에 로그인하고 오른쪽 위 **+ → New repository** 를 클릭합니다.
2. 저장소 이름을 `otter-club-mc-launcher` 로 정하고 **Public** (또는 Private 도 가능) 으로 만듭니다.
3. 이 프로젝트 폴더(`otter-club-mc-launcher/`)의 내용을 저장소에 올립니다.

   - **GitHub Desktop 을 쓰는 경우**: *Add Local Repository* → 이 폴더 선택 → *Publish repository*
   - **명령어로 올리는 경우**:

     ```bash
     cd otter-club-mc-launcher
     git init
     git add .
     git commit -m "OTTER CLUB launcher v1.0.0"
     git branch -M main
     git remote add origin https://github.com/<본인아이디>/otter-club-mc-launcher.git
     git push -u origin main
     ```

4. 저장소의 **Settings → Actions → General → Workflow permissions** 에서
   **Read and write permissions** 를 선택하고 저장합니다.
   (태그 푸시 시 Releases 에 `.exe` 를 자동 업로드하기 위해 필요합니다.)

> `package.json` 의 `repository`, `build.publish` 에 있는 `YOUR_GITHUB_USERNAME` 은 그대로 두어도 됩니다.
> GitHub Actions 가 빌드할 때 실제 저장소 주소로 자동으로 바꿔 줍니다.

---

## 3. 2단계 — 관리자 툴로 manifest.json 생성 & 업로드

### 방법 A — 로컬 웹 빌더 (추천, 설치 없음)

1. `admin-tool/index.html` 을 더블클릭해 브라우저(Chrome/Edge)에서 엽니다.
   **파일은 인터넷으로 전송되지 않고 브라우저 안에서만 처리됩니다.**
2. **1) 모드팩 · 서버 정보** 입력
   - 모드팩 이름, 마크 버전(예: `1.21.1`), 로더(`fabric` / `forge` / `neoforge` / `vanilla`), 로더 버전
   - 서버 주소(`server.host`), 포트(기본 `25565`), 서버 표시 이름, 공지 문구
   - `baseUrl` 는 기본 `files` 그대로 두세요 (`manifest.json` 옆의 `files/` 폴더를 가리킵니다)
3. **2) 모드팩 폴더 선택** — 모드팩 폴더(또는 마크 인스턴스 폴더)를 통째로 드래그하거나 클릭해서 선택
   - `mods/` `config/` `resourcepacks/` `shaderpacks/` 안의 파일을 모두 읽어 **SHA-256 · 크기 · 상대 경로**를 계산합니다
   - `.DS_Store`, `Thumbs.db`, `*.part` 같은 찌꺼기와 다른 폴더(`saves/` 등)는 자동 제외됩니다
4. **3) 미리보기** 에서 완성된 `manifest.json` 을 확인합니다.
5. **⬇ dist-modpack.zip 다운로드** 를 클릭합니다.
   zip 안에는 아래 구조가 들어 있습니다.

   ```
   dist-modpack/
   ├── manifest.json
   ├── README-UPLOAD.md
   └── files/
       ├── mods/…
       ├── config/…
       ├── resourcepacks/…
       └── shaderpacks/…
   ```

6. 압축을 풀고 `dist-modpack/` 폴더를 저장소 **루트**에 그대로 올립니다(`git push`).
7. 저장소 **Settings → Pages** → *Build and deployment* 에서
   **Source: Deploy from a branch**, **Branch: `main` / `/ (root)`** → Save.
   잠시 뒤 아래 주소가 살아납니다 (Pages 배포는 30초~1분 정도 걸립니다).

   ```
   https://<본인아이디>.github.io/otter-club-mc-launcher/dist-modpack/manifest.json
   ```

   Pages 를 쓰지 않아도 `raw.githubusercontent.com` 주소도 동작합니다:

   ```
   https://raw.githubusercontent.com/<본인아이디>/otter-club-mc-launcher/main/dist-modpack/manifest.json
   ```

### 방법 B — CLI (모드팩 폴더가 같은 PC 에 있을 때)

```bash
node admin-tool/cli.js --src "C:\OTTER-CLUB-modpack" --out dist-modpack --zip dist-modpack.zip \
  --name "OTTER CLUB 코블몬" --mc 1.21.1 --loader fabric --loader-version 0.16.10 \
  --host mc.otterclub.kr --port 25565 --notice "서버 주소가 바뀌면 런처를 다시 실행해 주세요."
```

공지·소식(`news`)처럼 옵션이 많은 경우 JSON 옵션 파일을 만들어 `--config pack-options.json` 으로 넘기면 됩니다
(`sample-modpack/manifest.json` 의 `news` 부분 참고).

> ⚠️ `sample-modpack/manifest.json` 과 `manifest.neoforge.json` 은 **형식 예시용**입니다.
> 그 안의 파일 해시는 가짜 샘플 값이므로, 실제 배포 전에는 반드시 관리자 툴로 본인 모드팩을 스캔해 새로 만드세요.

---

## 4. 3단계 — 태그 푸시로 .exe 자동 빌드 & 시청자 배포

1. `config/launcher.config.json` 의 `manifestUrl` 을 위에서 확인한 주소로 바꿉니다. (한 줄 수정)

   ```json
   "manifestUrl": "https://<본인아이디>.github.io/otter-club-mc-launcher/dist-modpack/manifest.json",
   ```

2. (Microsoft 로그인을 쓸 경우) `azureClientId` 도 채웁니다 — [7장](#7-microsoft-정품-로그인-설정-azure-client-id).
3. 커밋 후 **태그를 푸시**합니다. 이 순간부터 빌드가 시작됩니다.

   ```bash
   git add config/launcher.config.json
   git commit -m "Configure manifest URL"
   git push
   git tag v1.0.0
   git push origin v1.0.0
   ```

4. GitHub 저장소 **Actions** 탭 → **Build Windows Launcher** 가 초록 체크로 끝나면(약 5~8분)
   **Releases** 에 새 릴리스가 생기고 아래 파일이 올라갑니다.

   - `OTTER-CLUB-Launcher-1.0.0-Setup.exe` — 설치 파일 (바탕화면/시작 메뉴 바로가기 생성)
   - `OTTER-CLUB-Launcher-1.0.0-Portable.exe` — 설치 없이 실행하는 포터블 버전
   - `latest.yml`, `*.blockmap` — 런처 자동 업데이트용 메타데이터

5. Releases 페이지 주소(예: `https://github.com/<아이디>/otter-club-mc-launcher/releases/latest`)를
   시청자에게 공유합니다. 시청자는 **Setup.exe** 하나만 받아 실행하면 끝입니다.

빌드 워크플로우(`.github/workflows/build.yml`)는 `v*` 태그 푸시와 **Actions 탭 수동 실행(workflow_dispatch)**을 지원합니다.

---

## 5. 4단계 — 이후 업데이트는 1분

시청자 런처는 실행할 때마다 `manifestUrl` 을 새로 받아 **모든 파일의 SHA-256 을 비교**합니다.
따라서 방송인은 아래만 하면 됩니다.

1. 모드 추가/삭제, `config/` 수정, 리소스팩·셰이더 교체, `server.host` 변경
2. 관리자 툴(`admin-tool/index.html`)을 다시 열고 모드팩 폴더 선택 → `dist-modpack.zip` 다운로드
3. 압축을 풀어 저장소의 `dist-modpack/` 을 통째로 덮어쓰기 → `git add . && git commit -m "pack update" && git push`

다음 방송 때 시청자가 런처를 켜면:

- **바뀐 파일만** 다운로드 (같은 파일은 다시 받지 않음, 해시 캐시로 빠름)
- **새 매니페스트에 없는 `mods/`·`config/`·`resourcepacks/`·`shaderpacks/` 파일은 자동 삭제**
- `server.host` / `server.port` 변경도 매니페스트만 바꾸면 바로 반영
- 공지(`notice`)와 소식(`news`) 카드도 즉시 갱신

> **런처 프로그램 자체**를 업데이트(UI 수정, 버그 수정, 새 버전 요구 Java 변경 등)할 때는
> `package.json` 의 `"version"` 을 올리고 새 태그(`v1.0.1`)를 푸시하면 됩니다.
> 시청자 런처는 `electron-updater` 로 GitHub Releases 의 새 버전을 자동으로 내려받습니다.
> (단, 이미 설치된 런처가 새 릴리스를 인식하려면 최초 배포본에 자동 업데이트 설정이 포함되어 있어야 합니다.)

---

## 6. 런처 설정 파일 (`config/launcher.config.json`)

런처의 이름·테마·매니페스트 주소는 `config/launcher.config.json` 한 파일에서 바꿉니다.
빌드된 앱에서는 `resources/config/launcher.config.json` 으로 포함되며,
사용자 PC의 `%APPDATA%\otter-club-mc-launcher\launcher.config.json` 을 추가하면 그 값이 우선 적용됩니다.

```json
{
  "appName": "OTTER CLUB",
  "windowTitle": "OTTER CLUB Launcher",
  "theme": { "primary": "#8b5cf6", "accent": "#22d3ee", "pink": "#f472b6", "background": "#0a0612" },
  "manifestUrl": "https://YOUR_GITHUB_USERNAME.github.io/otter-club-mc-launcher/dist-modpack/manifest.json",
  "azureClientId": "YOUR_AZURE_APPLICATION_CLIENT_ID",
  "allowOfflineTest": true,
  "autoUpdate": true,
  "defaultRamMb": 4096,
  "minRamMb": 2048,
  "maxRamMb": 16384,
  "discordUrl": ""
}
```

| 키 | 설명 |
|---|---|
| `appName` / `windowTitle` | 런처에 표시되는 브랜드 이름과 창 제목 |
| `theme` | UI 포인트 색상 (primary 퍼플, accent 시안, pink, background) |
| `manifestUrl` | 시청자 런처가 실행 시 받아오는 `manifest.json` 주소 **(필수)** |
| `azureClientId` | Microsoft 로그인용 Azure 앱 Client ID (비워 두면 Microsoft 로그인 비활성 + 오프라인 테스트만) |
| `allowOfflineTest` | 개발자/테스트용 오프라인 모드 허용 여부 (배포 시에도 `true` 가능하지만 UI 에서 "개발/테스트 전용"으로 명확히 구분됨) |
| `autoUpdate` | `electron-updater` 자동 업데이트 사용 여부 |
| `defaultRamMb` / `minRamMb` / `maxRamMb` | RAM 슬라이더 기본값과 범위 |
| `discordUrl` | (선택) 추후 UI 에서 열 수 있는 디스코드 주소 |

---

## 7. Microsoft 정품 로그인 설정 (Azure Client ID)

런처는 Microsoft 표준 **Device Code Flow** 를 직접 구현합니다. (`msmc` 같은 외부 인증 라이브러리 없이 동작)

1. [Azure Portal](https://portal.azure.com) 에 Microsoft 계정으로 로그인 → **Microsoft Entra ID** 로 이동합니다.
2. 왼쪽 메뉴 **앱 등록(App registrations) → + 새 등록(New registration)**
   - 이름: `OTTER CLUB Launcher`
   - 지원되는 계정 유형: **개인 Microsoft 계정만(Only personal Microsoft accounts)** 또는
     "조직 디렉터리의 계정 및 개인 Microsoft 계정" 모두 가능
   - 리디렉션 URI: 비워 둡니다 (Device Code Flow 는 리디렉션 불필요)
   - 등록 클릭
3. **인증(Authentication)** 메뉴 → 아래로 스크롤 **고급 설정 → 퍼블릭 클라이언트 흐름 허용(Allow public client flows)** 을 **예** 로 바꾸고 저장합니다.
4. 앱 개요 페이지의 **애플리케이션(클라이언트) ID** 를 복사해
   `config/launcher.config.json` 의 `"azureClientId"` 에 넣습니다. (한 줄 수정)
5. 시청자가 **Microsoft 로그인** 을 누르면:
   - 런처에 `XXXX-XXXX` 형태의 코드가 표시됩니다
   - 시청자는 `https://www.microsoft.com/link` 에서 코드를 입력하고 본인 Microsoft 계정으로 로그인합니다
   - 런처가 자동으로 로그인을 감지하고 Xbox Live → XSTS → Minecraft 프로필을 거쳐 정품 세션을 만듭니다
   - Minecraft: Java Edition 을 보유하지 않은 계정은 "보유하고 있지 않습니다" 안내가 표시됩니다
   - 로그인 토큰(MS refresh token)은 Electron `safeStorage` 로 암호화되어 `%APPDATA%\otter-club-mc-launcher\account.json` 에 저장됩니다

> **오프라인 테스트 모드**: `설정 → 계정` 아래 "개발자 · 테스트 전용" 섹션에서 켤 수 있습니다.
> 정품 서버(`online-mode=true`)에는 접속할 수 없고, 방송 테스트/오프라인 서버에서만 쓰세요.
> 오프라인 UUID 는 Java 의 `OfflinePlayer:<이름>` 방식(3.0 UUID)과 동일하게 만들어집니다.

---

## 8. manifest.json 스키마

```jsonc
{
  "schemaVersion": 1,
  "name": "OTTER CLUB 코블몬",
  "id": "otter-club-cobblemon",            // 게임 폴더(인스턴스) 구분자. 비우면 name 으로 자동 생성
  "version": "1.0.0",
  "updatedAt": "2026-12-22T12:00:00.000Z",
  "minecraft": {
    "version": "1.21.1",                    // 마크 버전
    "loader": "fabric",                     // fabric | forge | neoforge | vanilla
    "loaderVersion": "0.16.10",             // fabric/forge/neoforge 필수 (vanilla 는 생략)
    "javaVersion": 21                       // (선택) 생략 시 MC 버전으로 자동 판정: 17 / 21 / 25
  },
  "server": {
    "host": "mc.otterclub.kr",              // 서버 주소 (바꾸면 시청자 자동 접속 주소가 바뀜)
    "port": 25565,
    "name": "OTTER CLUB 시참 서버",
    "description": "🦦 수달과 함께하는 시참 서버 — 매일 밤 10시 오픈!"   // (선택) 핑 MOTD 가 없을 때 표시
  },
  "files": {
    "baseUrl": "files",                     // manifest.json 기준 상대 경로 또는 https 절대 주소
    "items": [
      { "path": "mods/cobblemon-fabric-1.6.1+1.21.1.jar", "sha256": "<64자리 hex>", "size": 42311890, "category": "mod" }
    ]
  },
  "managedDirs": ["mods", "config", "resourcepacks", "shaderpacks"],   // 구버전 자동 삭제 범위
  "delete": [],                             // (선택) 명시적으로 지울 경로. managedDirs 밖 파일도 가능
  "news": [                                 // (선택) 공지 카드. pinned 가 위로, 최신 날짜 순
    { "id": "open", "title": "🎉 시참 오픈!", "body": "내용", "date": "2026-12-22", "tag": "공지", "pinned": true }
  ],
  "notice": "서버 주소나 모드가 바뀌면 런처를 다시 실행해 주세요.",   // (선택) 상단 공지 바
  "launch": {                               // (선택) 추가 JVM/게임 인자
    "jvmArgs": ["-XX:+UseG1GC"],
    "gameArgs": []
  }
}
```

- 파일 URL 은 `item.url` 이 있으면 그것을, 없으면 `resolveBaseUrl(manifestUrl, baseUrl) + "/" + path` 를 사용합니다.
  경로의 공백 등은 자동으로 URL 인코딩됩니다.
- 해시는 소문자 64자리 hex 여야 하며, 다운로드한 파일의 크기와 SHA-256 이 둘 다 일치해야만 설치됩니다.
- 경로는 항상 게임 폴더 기준 상대 경로이며 `../`, 절대 경로, 드라이브 문자는 검증 단계에서 거부됩니다.

---

## 9. 멀티 로더 동작 방식

`manifest.json` 의 `minecraft` 세 값만 바꾸면 시청자 런처가 자동으로 해당 로더를 설치·전환합니다.

| loader | 설치 방법 | 실행 클래스 |
|---|---|---|
| `vanilla` | Mojang `version_manifest_v2.json` → 버전 JSON → 클라이언트 jar·라이브러리·에셋 다운로드 | `net.minecraft.client.main.Main` |
| `fabric` | Fabric Meta `…/versions/loader/{mc}/{loader}/profile/json` 프로필을 받아 Vanilla 와 `inheritsFrom` 병합 → 라이브러리 다운로드 | `net.fabricmc.loader.impl.launch.knot.KnotClient` |
| `forge` | `maven.minecraftforge.net/.../forge-{mc}-{forge}-installer.jar` 다운로드 → `java -jar installer --installClient <gameDir>` 무인 설치 → 설치된 버전 JSON 병합 | 버전 JSON 의 `mainClass` (`.binpatch` / `Launch`) |
| `neoforge` | `maven.neoforged.net/releases/.../neoforge-{ver}-installer.jar` 다운로드 → `--installClient` 무인 설치 → 버전 JSON 병합 | `cpw.mods.bootstraplauncher.BootstrapLauncher` |

- 버전 폴더(`instances/<manifest.id>/`)는 `manifest.id` 별로 분리되므로, 저장소를 여러 개 두고
  `manifestUrl` 만 바꿔 끼우면 **같은 런처로 여러 서버/모드팩을 오갈 수 있습니다**.
- 실행 인자는 Mojang `version.json` 의 `arguments.game` / `arguments.jvm` 규칙(OS·feature 게이트, 플레이스홀더)을 그대로 해석합니다.
  Fabric/NeoForge/Forge 가 설치한 버전 JSON 도 동일한 경로로 처리됩니다.
- 서버 자동 접속:
  - MC ≥ 1.20 (연도형 `26.x` 포함): `--quickPlayMultiplayer host:port`
  - MC ≤ 1.19: `--server host --port port`
- Java 요구 버전 자동 판정:
  - 1.16 이하 → Java 8 · 1.17~1.20.4 → Java 17 · 1.20.5~1.21.x → Java 21 · 26.x / 26w 스냅샷 → Java 25
  - `minecraft.javaVersion` 으로 직접 지정 가능
  - 설치된 Java 가 없으면 UI 에서 **Java 자동 다운로드**(Adoptium API) 또는 Adoptium 공식 페이지 열기

---

## 10. 시청자에게 안내할 내용

시청자에게는 아래 3줄만 공유하면 됩니다.

1. Releases 페이지에서 `OTTER-CLUB-Launcher-…-Setup.exe` 를 내려받아 설치합니다.
2. 실행하면 Windows 똑똑한 화면(SmartScreen)이 "Windows의 PC 보호"를 띄울 수 있습니다 →
   **추가 정보 → 실행** 을 누르면 됩니다. (무료 배포라 코드 서명 인증서가 없어서 생기는 경고입니다)
3. 런처에서 **Microsoft 로그인** → **게임 시작** 버튼을 누르면 서버로 자동 접속됩니다. 모드팩은 자동으로 받아집니다.

> Java 가 없다면 런처가 Java 21 등 필요한 버전을 알려 주고 `Java 자동 다운로드` 버튼으로 설치할 수 있습니다.
> 게임 폴더는 `%APPDATA%\otter-club-mc-launcher\instances\<manifest id>\` 에 생깁니다.

---

## 11. 프로젝트 구조

```
otter-club-mc-launcher/
├── .github/workflows/build.yml      # 태그 푸시 → Windows .exe 자동 빌드 + Releases 업로드
├── config/launcher.config.json      # 런처 이름·테마·manifestUrl·Azure Client ID
├── build/icon.png, icon.ico         # 앱 아이콘 (OTTER CLUB 발바닥)
├── src/
│   ├── main/                        # Electron 메인 프로세스 (TypeScript, Electron 의존 없는 핵심 모듈 분리)
│   │   ├── main.ts                  # 창 생성·IPC·실행 파이프라인·자동 업데이트
│   │   ├── manifest.ts              # 매니페스트 스키마 검증·URL 해석·구버전 경로 계산
│   │   ├── sync.ts                  # SHA-256 기반 다운로드/구버전 삭제 동기화 엔진
│   │   ├── java.ts                  # Java 17/21/25 요구 판정·자동 탐지·Adoptium URL
│   │   ├── launch.ts                # 멀티 로더 실행 인자 생성 (quickPlay / --server 폴백)
│   │   ├── loader.ts                # Mojang/Fabric/Forge/NeoForge URL·메이븐 경로·병합
│   │   ├── installer.ts             # 버전/라이브러리/에셋 다운로드 + 로더 installer 실행
│   │   ├── auth.ts                  # Microsoft Device Code OAuth + Xbox/MC 체인 + 오프라인 세션
│   │   ├── ping.ts                  # 서버 목록 핑(SLP) TCP 클라이언트
│   │   ├── config.ts                # launcher.config.json 로드/병합
│   │   └── store.ts                 # 설정·계정 저장 (safeStorage 암호화)
│   ├── preload/preload.ts           # contextBridge 로 window.otterAPI 노출
│   └── renderer/                    # index.html + styles.css + app.js (다크 퍼플 UI, 미리보기용 mock 포함)
├── admin-tool/
│   ├── index.html                   # 로컬 웹 빌더 (폴더 드래그 → manifest + zip)
│   ├── manifest-builder.js          # 브라우저/Node 공용 UMD (SHA-256, manifest 생성, ZIP 작성)
│   └── cli.js                       # Node CLI 빌더
├── sample-modpack/
│   ├── manifest.json                # 코블몬 Fabric 1.21.1 예시
│   ├── manifest.neoforge.json       # NeoForge 1.21.1 예시
│   └── README.md
├── tests/                           # node:test 단위 테스트 63개
├── package.json                     # electron-builder (NSIS + portable) 설정
├── tsconfig.json
└── README.md
```

---

## 12. 개발자 가이드 (테스트·로컬 실행)

```bash
npm ci            # 의존성 설치 (electron 바이너리 포함)
npm run build     # TypeScript 컴파일 → dist/
npm test          # 빌드 + 단위 테스트 (node --test)
npm start         # Electron 런처 실행
npm run dist:local  # Windows 설치 파일/포터블 로컬 빌드 (Windows 에서 실행)
```

### 단위 테스트가 검증하는 것

| 테스트 파일 | 검증 내용 |
|---|---|
| `manifest-builder.test.js` | SHA-256 순수 JS 폴백 == Node crypto, 폴더 스캔/정크 제외/카테고리 정렬, 잘못된 입력 오류, ZIP(store) 구조·CRC·UTF-8, **CLI 끝까지 실행**, 샘플 매니페스트 유효성 |
| `manifest.test.js` | 경로 정규화/경로 탈출 차단, 스키마 검증(로더·해시·포트·중복), 뉴스 정렬, baseUrl/파일 URL 해석, 구버전 삭제 경로 계산 |
| `sync.test.js` | 첫 동기화(해시 검증), 재실행 시 0 다운로드, **매니페스트 변경 시 바뀐 파일만 다운로드 + 구버전 자동 삭제**, 사용자 데이터 보존, 손상 파일 자동 복구, SHA-256 불일치 실패 처리, 재시도, 경로 탈출 차단 |
| `launch.test.js` | Vanilla/Fabric/NeoForge/legacy Forge 실행 인자, **quickPlay(1.20+) vs `--server/--port`(1.19 이하)**, rules(OS/feature) 평가, inheritsFrom 병합, 클래스패스 구분자, 플레이스홀더 치환 |
| `java.test.js` | MC 버전별 Java 8/17/21/25 판정, `java -version` 파싱(5종 벤더), Java 선택 우선순위, Adoptium URL, 설치 탐지(가짜 실행) |
| `auth.test.js` | 오프라인 UUID(Java `OfflinePlayer` 규격), Device Code 요청/폴링(pending·slow_down), XBL→XSTS→MC→프로필 전체 체인, refresh token, XErr 안내, 미보유 계정 404 |
| `ping.test.js` | 실제 로컬 TCP 모의 서버와 SLP 핸드셰이크/파싱, MOTD 컴포넌트 평문화, 타임아웃·연결 실패·깨진 응답 처리 |
| `loader.test.js` | 메이븐 경로, 로더별 URL, OS 규칙 라이브러리 필터, 구형/신형 natives 분류, inheritsFrom 체인/순환 오류, **모의 HTTP 로 Vanilla 전체 설치 + 재실행 시 재다운로드 없음** |
| `config-store.test.js` | `launcher.config.json` 병합/우선순위/경고, RAM 반올림, 설정 저장/불러오기, `safeStorage` 로 refresh token 암호화 저장·복원 |

### 검증하지 못한 항목 (환경상)

- **실제 Windows `.exe` 빌드**: Linux 환경이라 `electron-builder --win` 을 직접 돌리지 못했습니다. GitHub Actions(`windows-latest`)에서 태그 푸시로 빌드됩니다.
- **실제 마인크래프트 서버 접속 / 실제 게임 실행**: 정품 계정·마크 서버·클라이언트가 없어 미검증입니다. (인자 생성·프로토콜 핑·동기화는 단위 테스트/모의 서버로 검증)
- **실제 Microsoft OAuth 로그인**: Azure Client ID 와 브라우저 로그인이 필요해 실제 계정으로는 시도하지 않았습니다. HTTP 체인은 모의 라우터로 검증했습니다.

---

## 13. 문제 해결 FAQ

**Q. 런처에 "매니페스트를 불러오지 못했습니다 (HTTP 404)" 가 떠요.**
A. `config/launcher.config.json` 의 `manifestUrl` 이 실제 파일 위치와 같은지 확인하세요. GitHub Pages 는 Settings → Pages 활성화 후 1분 정도 걸립니다. 브라우저에서 `manifestUrl` 을 직접 열어 JSON 이 보이면 정상입니다.

**Q. 시청자에게 모드가 예전 그대로 보여요.**
A. GitHub/CDN 캐시 때문에 몇 분 늦을 수 있습니다. 런처는 요청마다 `?t=타임스탬프` 를 붙여 캐시를 우회합니다. 그래도 안 되면 `무결성 재검사` 버튼을 누르고, Pages 재배포가 끝났는지 확인하세요.

**Q. "SHA-256 불일치" 오류가 나요.**
A. 다운로드 중 파일이 깨졌거나 `dist-modpack/files/` 와 `manifest.json` 이 서로 다른 버전입니다. 관리자 툴로 다시 만들어 **둘을 함께** 덮어쓰세요.

**Q. Fabric 프로필을 못 찾아요.**
A. `minecraft.loaderVersion` 이 해당 MC 버전용 Fabric Loader 인지 확인하세요 (`https://meta.fabricmc.net/v2/versions/loader/1.21.1` 에서 확인 가능).

**Q. Forge/NeoForge 설치가 실패해요.**
A. Forge/NeoForge installer 는 Java 가 필요합니다. 매니페스트의 MC 버전에 맞는 Java(17/21/25)가 설치되어 있어야 하며, installer 로그가 런처의 `로그` 화면에 그대로 표시됩니다.

**Q. Microsoft 로그인 버튼을 눌러도 코드가 안 떠요.**
A. `azureClientId` 가 아직 `YOUR_AZURE_APPLICATION_CLIENT_ID` 인지 확인하세요. Azure 앱 등록에서 **퍼블릭 클라이언트 흐름 허용 = 예** 를 빠뜨리면 토큰 요청이 거부됩니다.

**Q. SmartScreen 경고가 떠요.**
A. 코드 서명 인증서가 없는 무료 배포의 정상 동작입니다. "추가 정보 → 실행"을 안내하세요. (원하시면 유료 코드 서명 인증서를 구매해 `electron-builder` 의 `win.certificateFile` 로 서명할 수 있습니다.)

**Q. Java 는 있는데 "Java 21 이 필요합니다" 라고 해요.**
A. 다른 버전(예: Java 17)만 감지된 경우입니다. `Java 자동 다운로드` 를 누르면 Adoptium 공식 API 에서 해당 버전을 받아 `%APPDATA%\otter-club-mc-launcher\runtime\jdk-<버전>\` 에 설치합니다. 직접 설치한 Java 경로를 쓰고 싶다면 `javaPath` 를 설정 파일이 아닌 런처 설정에 추가하면 됩니다(추후 UI 확장 지점).

**Q. `dist-modpack` 을 다른 곳(CDN)에 올리고 싶어요.**
A. `manifest.json` 의 `files.baseUrl` 에 `https://cdn.example.com/otter/files` 같은 절대 URL 을 넣으면 됩니다. 파일별로 다른 URL 이 필요하면 `files.items[].url` 을 쓰세요.

---

## ⚖️ 주의사항

- 이 런처는 Mojang/Microsoft 의 공식 제품이 아닙니다. 마인크래프트를 플레이하려면 **Microsoft 가 제공하는 정품 계정**이 필요합니다.
- 모드(mod jar 등)의 라이선스는 각 모드 제작자의 것을 따릅니다. 방송·배포 전에 각 모드의 재배포 허용 범위를 확인하세요. (일반적으로 `dist-modpack/files` 는 GitHub Public 저장소 대신 별도 저장소/비공개 방식으로 두는 것이 안전할 수 있습니다.)
- 오프라인 테스트 모드는 개발·테스트 목적이며, 정품 서버 접속에는 사용할 수 없습니다.
