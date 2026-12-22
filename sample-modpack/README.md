# sample-modpack — manifest.json 예시 2종

| 파일 | 로더 | 마크 버전 | 서버 |
|---|---|---|---|
| `manifest.json` | Fabric `0.16.10` | 1.21.1 | `mc.otterclub.kr:25565` |
| `manifest.neoforge.json` | NeoForge `21.1.77` | 1.21.1 | `event.otterclub.kr:25566` |

두 파일 모두 `OTTER CLUB Launcher` 의 `validateManifest()` 를 통과하는 **형식 예시**입니다.

> ⚠️ **주의**: 안에 들어 있는 `sha256` 값은 예시용으로 만든 가짜 해시입니다.
> 실제 배포용 매니페스트는 반드시 `admin-tool/index.html` (또는 `admin-tool/cli.js`)로
> 본인 모드팩 폴더를 스캔해서 새로 만들어 주세요.
>
> ```bash
> node admin-tool/cli.js --src "C:\OTTER-CLUB-modpack" --out dist-modpack --zip dist-modpack.zip \
>   --name "OTTER CLUB 코블몬" --mc 1.21.1 --loader fabric --loader-version 0.16.10 \
>   --host mc.otterclub.kr --port 25565
> ```

## 다른 로더 예시로 바꾸기

`manifest.json` 의 `minecraft` 부분만 바꾸면 같은 런처로 다른 로더 서버에 접속할 수 있습니다.

```json
"minecraft": { "version": "1.21.1", "loader": "neoforge", "loaderVersion": "21.1.77" }
```
