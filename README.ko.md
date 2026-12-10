<h1 align="center">▶ playonce</h1>

<p align="center">
  <b>한 번 플레이하면, AI가 고칩니다.</b><br>
  웹 게임의 버그를 한 번 플레이해서 녹화하세요. AI 코딩 에이전트가 똑같은 판을 한 프레임씩 그대로 다시 돌려 원인을 찾고, 그 녹화를 시험으로 남깁니다.
</p>

<p align="center">
  <a href="https://github.com/chodingcoder/playonce/actions/workflows/ci.yml"><img src="https://github.com/chodingcoder/playonce/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A522-339933" alt="node >= 22">
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT">
  <img src="https://img.shields.io/badge/MCP-ready-7c3aed" alt="MCP ready">
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="#세-동작이면-끝">세 동작</a> ·
  <a href="#빠른-시작">빠른 시작</a> ·
  <a href="#에이전트가-받는-것">에이전트가 받는 것</a> ·
  <a href="#명령어">명령어</a> ·
  <a href="#한계">한계</a>
</p>

![사람이 플레이하다 버그 순간에 F8을 누르면, AI 에이전트가 같은 판을 다시 돌려 깃발 직전 프레임들의 그림과 숫자를 받습니다.](docs/hero.png)

게임 버그는 **시간 위의 한 순간**입니다. 글로는 그 순간을 옮길 수 없습니다. *"2레벨에서 스프링 밟으면 가끔 바닥을 뚫고 떨어져요"* 는 언제·왜에 대한 짐작일 뿐입니다. playonce는 그 순간 자체를 옮겨서, 에이전트가 몇 번이고 그 자리에 서 볼 수 있게 합니다.

## 세 동작이면 끝

| | 무슨 일이 일어나나 | 치는 것 |
|---|---|---|
| **1. 내가 플레이** | 작은 녹화 막대가 붙은 창에서 게임이 열립니다. 평소처럼 플레이하다 버그가 난 순간 **F8**, 끝낼 때 **F9**, 그리고 한 줄 메모. | `npx playonce record http://localhost:5173` |
| **2. 에이전트가 재생** | 같은 판을 창 없이, 매번 똑같이 다시 돌립니다. 깃발 *직전* 프레임들, 각 프레임의 그림, 게임 숫자, 누르고 있던 키, 오류까지. | *"playonce로 1번 녹화 재생해서 버그 고쳐줘"* |
| **3. 고친 게 남는다** | 그 녹화가 시험이 됩니다. 버그가 있는 동안은 실패하고, 고치면 통과합니다. 다른 시험과 함께, CI에서도 돕니다. | `npx playonce check 1 --frame 500-639 --expect "state.y <= 600"` |

## 설치

**필요한 것:** Node.js 22 이상, 그리고 Chrome·Edge·Brave·Chromium 중 하나. 미리 깔 것은 없습니다(`npx`가 받아 옵니다).

전역 `playonce` 명령을 쓰려면:

```bash
npm install -g playonce
```

## 빠른 시작

**1. 녹화.** 평소처럼 게임 개발 서버를 켜고:

```bash
npx playonce record http://localhost:5173    # :5173, dist 같은 폴더, .html 파일도 됩니다
                                             # --serve "npm run dev" 로 서버까지 켜게 할 수도 있습니다
```

게임과 작은 녹화 막대가 있는 크롬 창이 뜹니다. 버그가 날 때까지 플레이하고, 그 순간 **F8**을 누릅니다(여러 번 눌러도 됩니다). **F9**를 누르고 뭐가 잘못됐는지 한 줄 쓰고 Enter. 녹화는 `.playonce/tapes/001-….json`에 저장되고, 곧바로 똑같이 재생되는지 확인합니다.

**2. 에이전트에게 넘기기.**

```bash
npx playonce init     # 프로젝트마다 한 번: AGENTS.md / CLAUDE.md 안내, Claude Code 스킬, .mcp.json
```

그다음엔 이렇게 말하면 됩니다: *"playonce로 1번 녹화를 재생해서 버그 고쳐줘"*.

**3. 고친 걸 시험으로 묶기.**

```bash
npx playonce check 1 --frame 500-639 --expect "state.y <= 600" --why "바닥이 떨어짐을 막아야 함"
npx playonce test
```

> 아직 npm에 올리기 전이라면, 이 저장소에서 바로 쓰는 명령은 `npx github:chodingcoder/playonce record …` 입니다.

### 예제로 해 보기

저장소에는 일부러 버그를 하나 넣은 작은 플랫폼 게임 [Sky Hopper](examples/sky-hopper)와 그 버그를 찍은 녹화가 들어 있습니다.

**[브라우저에서 버그 있는 게임 해 보기 →](https://chodingcoder.github.io/playonce/examples/sky-hopper/)** (2레벨에서 스프링을 밟고 계속 오른쪽으로)

```bash
cd examples/sky-hopper
npx playonce replay 1    # 버그 보기
npx playonce test        # game.js를 고치기 전까지는 실패
```

## 에이전트가 받는 것

```text
$ npx playonce replay 1
Tape 001 "jumped on the spring and fell through the floor"
  game: ./ · 1280×720 · 639 frames (10.7s) · recorded 2026-12-08 in chrome 158.0.8127.108
  🚩 flag 1 at frame 578 (9.6s)
  inputs: 12 (keys ArrowRight, Space · 1 mouse press · 6 mouse moves)

Replay: same as the recording (22 of 22 checkpoints matched).   [replayed in 4.3s]

Flag 1 at frame 578:
  frame   458    7.6s  keys: ArrowRight  {"level":2,"x":930,"y":-564,"vy":-600,"onGround":false,"coins":0}
  frame   503    8.4s  keys: ArrowRight  {"level":2,"x":1155,"y":-583,"vy":525,"onGround":false,"coins":0}
  frame   533    8.9s  keys: ArrowRight  {"level":2,"x":1246,"y":-127,"vy":1275,"onGround":false,"coins":0}
  frame   553    9.2s  keys: ArrowRight  {"level":2,"x":1246,"y":386,"vy":1775,"onGround":false,"coins":0}
  frame   568    9.5s  keys: ArrowRight  {"level":2,"x":1246,"y":880,"vy":2150,"onGround":false,"coins":0}
  frame   578    9.6s 🚩  keys: ArrowRight  {"level":2,"x":1246,"y":1261,"vy":2400,"onGround":false,"coins":0}
  picture: .playonce/out/001/sheet-1.jpg
  single frames: .playonce/out/001/frame-*.jpg

Inputs near flag 1: 609: ArrowRight up

Errors during the replay: none
```

…그리고 그 프레임들을 모은 장면 모음 그림:

![재생 프레임 여섯 장. 마지막 깃발 프레임에서 플레이어가 바닥을 뚫고 내려가고 vy가 계속 커집니다](docs/contact-sheet.jpg)

거기서 에이전트가 스스로 더 파고듭니다. 예를 들어 *한 프레임에 몇 픽셀 떨어지는지, 바닥 두께와 비교하면?*

```bash
npx playonce replay 1 --at 550-570 --eval "Math.round(state.vy / 60)" --eval "state.y + 40"
```

```text
  frame   553    9.2s  keys: ArrowRight  {"level":2,"x":1246,"y":386,"vy":1775,"onGround":false,"coins":0}
      Math.round(state.vy / 60) = 30
      state.y + 40 = 426
```

`--eval`에는 어떤 자바스크립트 식이든 넣을 수 있습니다. `state`는 지켜보는 게임 숫자(아래 참고), `frame`은 프레임 번호입니다. 전역 변수도 읽을 수 있지만, 모듈이나 함수 안에 갇힌 변수는 못 읽으니 `watch`로 내보내 주세요.

고친 뒤에 재생하면 무엇이 달라졌는지 알려줍니다.

```text
Replay: differs from the recording from frame 570 (9.5s) — game numbers.
  y: 953 → 520
  vy: 2200 → 0
  onGround: false → true
```

## 플레이하는 동안 화면에 뜨는 것

게임 파일에는 아무것도 추가되지 않습니다. 창 위쪽에 막대 하나가 떠 있고, 메모는 1초면 쓸 수 있는 한 줄입니다.

| 녹화 중 | 한 줄 메모 쓰기 |
|---|---|
| ![녹화 막대: 녹화 시간, 깃발 개수, Finish, F8/F9 안내](docs/recording.png) | ![메모 창: "What went wrong? (one line)"에 "jumped on the spring and fell through the floor"](docs/note.png) |

## 왜 필요한가

AI 코딩 에이전트는 게임 코드를 잘 쓰지만 **직접 플레이하지는 못합니다.** 그래서 버그는 늘 말로 설명해야 합니다.

> "2레벨에서 스프링 밟으면 가끔 바닥을 뚫고 떨어져요. 항상은 아니고요."

에이전트는 코드를 읽고 짐작해서 고친 뒤 *"고쳤습니다!"* 라고 합니다. 다시 해 보면 그대로입니다. 타이밍 버그, 물리 버그, "3분쯤 지나야 나오는" 버그가 특히 그렇습니다. 에이전트는 그 순간을 볼 수 없고, 사람은 보여줄 방법이 없습니다.

**playonce는 보여줄 방법을 줍니다.** 평소처럼 한 번 플레이하면 됩니다. playonce는 입력뿐 아니라 게임을 매번 다르게 만드는 것들, 즉 시계·난수·파일 로딩 시간까지 함께 기록합니다. 에이전트는 그 판을 창 없이 **매번 똑같이** 다시 돌리면서, 일이 틀어진 바로 그 프레임의 그림·게임 숫자·누르고 있던 키·오류를 봅니다. 고친 뒤에는 그 녹화가 시험으로 남아서, 같은 버그가 몰래 돌아오지 못합니다.

- 🎮 **게임 코드를 고칠 필요가 없습니다.** Three.js, Phaser, Pixi, Babylon, 캔버스, DOM 모두 됩니다. 선택 사항인 한 줄을 넣으면 보고서가 더 정확해집니다.
- 🎯 **똑같은 재생.** 같은 프레임은 몇 번을 돌려도 같은 화면, 같은 숫자입니다. playonce가 매번 그걸 확인합니다.
- 🚩 **F8로 순간을 찍습니다.** 에이전트는 원인이 있는 깃발 *직전* 프레임들을 받습니다.
- 🧪 **녹화가 시험이 됩니다.** `playonce check`로 "600프레임에 플레이어는 바닥 위에 있어야 한다"를 넣고, `playonce test`로 모든 녹화를 돌립니다. CI에서도 됩니다.
- 🤖 **에이전트용.** 짧은 글 보고서, 장면 모음 그림, MCP 서버, 그리고 Claude Code / Codex / Cursor에게 쓰는 법을 알려주는 `playonce init`.
- 🔒 **내 컴퓨터 안에서만.** 아무것도 밖으로 나가지 않습니다. 계정·추적·클라우드 없음.

### playonce와 다른 방법

| | 에이전트가 받는 것 | 코드를 바꾼 뒤 다시 돌릴 수 있나 | 빌드를 실패시킬 수 있나 |
|---|---|---|---|
| **playonce** | 버그 직전 프레임들의 그림·게임 숫자·입력·오류 | 예, 매번 똑같이 | 예, `playonce test` |
| 화면 녹화 | 버그가 난 영상 | 아니요, 한 번 찍은 그대로 | 아니요 |
| 글로 설명 | 한 순간에 대한 문장 | 아니요 | 아니요 |
| 손으로 쓴 브라우저 시험(Playwright, Puppeteer) | 직접 쓴 단언 | 기다림(wait)을 제대로 넣었을 때만. 게임은 잘 흔들립니다 | 예 |
| 엔진 자체의 리플레이 기능 | 그 엔진 안에서만 쓰는 기록 | 되는 경우가 많음 | 되는 경우가 많음 |

## 명령어

| 명령 | 하는 일 |
|---|---|
| `playonce record [게임]` | 창을 열고 플레이를 녹화. **F8** = 버그 순간 표시, **F9** = 끝내고 한 줄 메모. `--serve "<명령>"`, `--port <n>` (서버가 URL을 출력하지 않을 때), `--size 960x540` (기본값 `1280x720`), `--note "..."`, `--dark`, `--no-verify` |
| `playonce list` | 이 프로젝트의 녹화 목록(메모·깃발·검사) |
| `playonce replay <녹화>` | 창 없이 재생해서 깃발 주변 프레임(또는 `--at 812`, `--at 800-900`, `--at 13.5s`)을 그림과 함께 보고. `--eval "<식>"`, 눈으로 보려면 `--headed`. `--at`과 `--eval`은 여러 번 쓸 수 있음. |
| `playonce check <녹화> --frame <n\|a-b> --expect "<식>"` | 녹화를 시험으로. 넣자마자 지금 통과하는지 알려줌. `--why`, `--remove <n>` |
| `playonce test [녹화…]` | 검사가 있는 녹화를 모두 재생. 검사 실패나 잡히지 않은 오류가 있으면 실패(`--allow-errors`). `--json`. 실패 시 종료 코드 1 |
| `playonce init` | 이 프로젝트의 에이전트에게 playonce 쓰는 법을 알려줌 |
| `playonce mcp` | MCP 서버 실행(stdio) |

공통 옵션:

- `--browser <name>`: `chrome`, `msedge`, `chromium` 또는 브라우저 실행 파일 경로를 고릅니다.
- `-h`, `--help`: 사용법을 보여줍니다.
- `--version`: 버전을 출력합니다.

`<녹화>`는 번호(`1`, `001`)나 이름 일부. 종료 코드: `0` 정상, `1` 시험 실패, `2` 실행 불가.

## 설정

`playonce.config.json`에 설정을 둘 수 있습니다: `{ "game": "http://localhost:5173", "serve": "npm run dev", "size": "1280x720" }`

파일은 프로젝트 루트에 두며, 녹화에 쓸 기본값을 제공합니다. `port`와 `browser`도 넣을 수 있습니다.

브라우저 자동 감지 대신 직접 고르려면 `PLAYONCE_BROWSER`에 브라우저 이름이나 실행 파일 경로를 넣으세요. `--browser`로 직접 고르거나 녹화 설정에 `browser`를 넣으면 그쪽이 우선합니다.

## 선택 사항 한 줄: 게임 숫자

게임을 안 고쳐도 동작합니다. 그래도 어떤 숫자가 중요한지 알려주면 재생 비교가 그 숫자로 이뤄지고, 보고서에 나오고, 검사에서 `state`로 쓸 수 있습니다.

```js
window.playonce?.watch(() => ({ x: player.x, y: player.y, hp: player.hp, level }))
```

`window.playonce`는 playonce가 게임을 돌릴 때만 있으니, 평소에는 이 줄이 아무 일도 하지 않습니다. 숫자 몇 개 정도로 작게 유지하세요(1초에 두 번 읽습니다).

이 줄이 없어도 페이지가 드러내는 것은 다 쓸 수 있습니다(`document.querySelector('#score').textContent`, 전역 변수 등). 그때는 화면과 페이지 글자로 재생을 비교합니다.

## 에이전트 연결

`npx playonce init` 한 번이면 됩니다. `CLAUDE.md` / `AGENTS.md`에 짧은 안내를 넣고, `.claude/skills/playonce/`에 Claude Code 스킬을 깔고, `.mcp.json`에 MCP 서버를 추가합니다. 셸 명령을 쓸 수 있는 에이전트라면 명령어를 바로 써도 됩니다. MCP로 연결하려면:

```bash
claude mcp add playonce -- npx -y playonce mcp     # Claude Code
codex mcp add playonce -- npx -y playonce mcp      # Codex
```

Cursor 등: `.cursor/mcp.json`에 `{ "mcpServers": { "playonce": { "command": "npx", "args": ["-y", "playonce", "mcp"] } } }`. 윈도우에서는 `"command": "cmd", "args": ["/c", "npx", "-y", "playonce", "mcp"]`.

MCP 도구: `list_tapes`, `replay_tape`(보고서+장면 모음 그림), `view_frame`(한 프레임 큰 화면+숫자), `add_check` / `remove_check`, `run_tests`, `record_tape`(**사람이** 녹화하도록 창을 엶).

## CI에서

녹화는 작은 JSON 파일입니다. `.playonce/tapes/`를 깃에 올리고 다른 시험처럼 돌리면 됩니다(GitHub 러너에는 크롬이 이미 있습니다).

```yaml
- uses: actions/setup-node@v4
  with: { node-version: 22 }
- run: npm ci
- run: npx playonce test
```

폴더(`playonce record dist`)나 `--serve "npm run dev"`로 찍은 녹화는 게임을 스스로 띄웁니다. 주소(URL)로 찍은 녹화는 그 서버가 떠 있어야 합니다.

## 어떻게 똑같이 재생하나

게임이 매번 다르게 흘러가는 이유는 시간·난수·로딩 세 가지입니다. playonce는 코드를 건드리지 않고 페이지 안에서 셋 다 되풀이할 수 있게 만듭니다.

1. **가상 시계.** `performance.now()`, `Date`, `setTimeout`/`setInterval`, `requestAnimationFrame`, 이벤트 시각이 한 프레임에 정확히 1/60초씩 가는 시계를 따릅니다. 녹화 중에는 실제 시계를 따라가고, 재생 때는 게임이 그릴 수 있는 만큼 빨리 갑니다.
2. **씨앗이 정해진 난수.** `Math.random()`, `crypto.getRandomValues()`, `crypto.randomUUID()`가 녹화에 저장된 씨앗에서 나옵니다.
3. **로딩 시간은 세지 않습니다.** 파일·그림·글꼴·소리·WebAssembly를 불러오는 동안 시계가 멈추니, 디스크나 네트워크 속도가 결과를 바꾸지 못합니다.
4. **진짜 입력을 진짜 입력으로.** 키보드·마우스·휠·포인터 잠금(마우스 시점)을 도착한 프레임과 함께 기록하고, 같은 프레임 뒤에 진짜 브라우저 입력으로 다시 보냅니다.
5. **창 때문에 생기는 차이 없음.** 포커스·화면 보임 여부·전체 화면이 가상이라, 녹화 중에 다른 창으로 넘어가도 녹화 속 게임은 멈추지 않습니다.
6. **증거.** 0.5초마다(그리고 끝에) 게임 캔버스의 아주 작은 축소 그림, 페이지 글자의 지문, 지켜보는 숫자를 저장하고, 재생할 때마다 비교합니다. 어긋나면 처음 어긋난 프레임과 무엇이 달랐는지 알려줍니다. 모르는 척 넘어가지 않습니다.

예제와 실제 취미 게임 네 개(Three.js 3D 액션, 3D 캔버스 장난감, 2D 캔버스 액션, DOM 게임)로 시험했습니다. 모두 녹화한 그대로 재생됐고, 창에서 녹화한 뒤 창 없이 재생한 것도 똑같았습니다. 재생은 보통 실제 시간보다 2~3배 빠릅니다.

시험은 28개(단위 23, 끝에서 끝까지 5)이고 리눅스(Node 22·24)와 윈도(Node 24)에서 돕니다. CI의 마지막 단계는 실패를 예상합니다. 예제 녹화는 `game.js`에 버그가 남아 있는 동안 반드시 실패해야 하니까요. 맥 시험은 Actions 탭의 **CI (macOS)** → *Run workflow* 로 따로 돌립니다.

## 한계

재생이 어긋나면 playonce가 알려주고, 짐작 가는 원인이 있으면 같이 말해 줍니다. 아직 되풀이하지 못하는 것:

- **온라인·멀티플레이 게임**: 서버가 보내는 응답(WebSocket, WebRTC, 실시간 API 데이터)은 기록하지 않습니다.
- **Web Worker**: 답이 실제 시간으로 돌아옵니다(이것과 아래 두 가지는 재생이 어긋날 때 경고합니다).
- **소리 시계(`AudioContext.currentTime`)로 시간을 재는 게임 로직**. 소리 자체는 괜찮습니다.
- **게임패드·터치 입력**은 아직 기록하지 않습니다. 키보드·마우스·휠·포인터 잠금은 됩니다.
- **CSS 애니메이션/전환, Web Animations API, `<video>`**는 실제 시간으로 돕니다. 장식은 괜찮지만 게임 로직이 이것을 기다리면 어긋납니다.
- **iframe**: 맨 위 페이지만 기록합니다. 게임을 품은 페이지 말고 게임 자체 주소로 녹화하세요.
- **새로고침이나 페이지 이동**이 일어나면 녹화가 거기서 끝납니다.
- **파일은 녹화에 담지 않습니다.** 재생은 *지금의* 게임을 불러옵니다. 고친 뒤엔 그게 핵심이지만, 레벨이 바뀌면 옛 녹화는 다시 찍어야 할 수 있습니다.
- **매번 빈 상태로 시작합니다**: 저장된 게임·쿠키·로그인은 이어지지 않습니다.
- 녹화 중 게임은 **초당 60프레임**으로 돕니다(주사율 높은 모니터에서도).
- 크로미움 계열 브라우저만 됩니다.

## 녹화 파일 형식

녹화는 JSON 파일 하나입니다. 사람이 읽을 수 있고, 입력이 한 줄에 하나라 변경 비교(diff)도 편합니다. 형식 전체는 [영어 README](README.md#the-tape-format)에 있습니다. `.playonce/tapes/`는 깃에 올리고(시험입니다), 재생 그림이 쌓이는 `.playonce/out/`은 playonce가 알아서 깃에서 뺍니다.

## 자주 묻는 것

**게임을 바꾸나요?** 아니요. playonce가 게임을 돌릴 때만 페이지에 작은 스크립트를 얹습니다. 파일은 절대 고치지 않습니다.

**에이전트가 혼자 녹화할 수 있나요?** 녹화는 사람 몫입니다. 에이전트가 플레이를 못 해서 만든 도구니까요. 에이전트는 재생·조사·검사·시험을 맡습니다.

**그냥 화면 녹화하면 안 되나요?** 영상은 한 번 일어난 일을 보여줄 뿐입니다. 녹화(tape)는 *바뀐 코드로 다시 돌릴 수* 있어서, 에이전트가 고친 걸 증명하고 버그가 다시 안 생기게 지킵니다.

**뭔가 밖으로 보내나요?** 아니요. 계정도 추적도 클라우드도 없습니다. 녹화는 내 디스크의 파일 하나입니다.

**게임이 많이 바뀌면요?** 옛 녹화는 화면·페이지 글자·지켜보는 숫자로 비교합니다. 레벨을 크게 고쳤다면 그 장면을 다시 찍으세요. 녹화는 금방 찍힙니다.

## 개발

저장소 루트에서:

```bash
npm install
npm test
```

## 라이선스

[MIT](LICENSE)
