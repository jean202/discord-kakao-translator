# Discord -> Korean -> KakaoTalk

이 프로젝트는 디스코드 메시지를 감지해서 영어 메시지만 한국어로 번역한 뒤, 카카오톡 `나에게 보내기`로 전달합니다.

## 동작 방식

1. Discord bot이 메시지를 수신합니다. gateway 이벤트가 조용할 때는 REST polling fallback이 최근 새 메시지를 다시 확인합니다.
2. 영어 비중이 높은 메시지만 골라냅니다.
3. OpenAI API로 한국어 번역을 만듭니다.
4. KakaoTalk Message API로 내 카카오톡에 전달합니다.

## 준비물

- Node.js 20+
- Discord bot token
- Kakao Developers 앱
- OpenAI API key

## 1. 의존성 설치

```bash
npm install
```

## 2. 환경 변수 준비

```bash
cp .env.example .env
```

`.env`에서 아래 값들을 채웁니다.

- `DISCORD_BOT_TOKEN`: Discord bot token
- `DISCORD_GUILD_IDS`: 감시할 서버 ID 목록 (`쉼표 구분`, 선택)
- `DISCORD_CHANNEL_IDS`: 감시할 채널 ID 목록 (`쉼표 구분`, 선택)
- `DISCORD_ALLOW_DM`: DM도 받을지 여부
- `DISCORD_ALLOWED_USER_IDS`: 특정 친구만 허용하고 싶을 때 사용
- `DISCORD_BLOCKED_USER_IDS`: 제외할 사용자 ID 목록
- `DISCORD_SELF_USER_IDS`: 이 사용자들이 보낸 메시지는 카카오로 보내지 않음 (`쉼표 구분`, 선택). 비워두면 `DISCORD_ACTIVE_USER_IDS`를 대신 사용
- `DISCORD_ACTIVE_USER_IDS`: 이 사용자들이 최근 같은 채널에서 활동했으면 카카오 전송을 잠시 멈춤 (`쉼표 구분`, 선택)
- `DISCORD_ACTIVE_CHANNEL_WINDOW_MS`: 최근 활동으로 간주할 시간(ms), 기본값 `120000`
- `DISCORD_POLL_INTERVAL_MS`: Discord REST polling fallback 주기(ms), 기본값 `15000`
- `DISCORD_POLL_CATCHUP_MS`: 시작 직후 최근 메시지를 얼마까지 따라잡을지(ms), 기본값 `1800000`
- `KAKAO_REST_API_KEY`: Kakao REST API 키
- `KAKAO_CLIENT_SECRET`: 사용 중이면 입력, 아니면 비워도 됨
- `KAKAO_REDIRECT_URI`: 카카오 로그인 Redirect URI
- `KAKAO_TOKEN_PATH`: 발급된 토큰을 저장할 파일 경로
- `KAKAO_TIMEOUT_MS`: 카카오 API 요청 타임아웃(ms)
- `KAKAO_MAX_RETRIES`: 카카오 API 재시도 횟수
- `KAKAO_RETRY_DELAY_MS`: 카카오 API 재시도 기본 대기 시간(ms)
- `KAKAO_WEB_URL`: Discord 링크를 만들 수 없을 때만 사용할 fallback 링크 (`선택`)
- `OPENAI_API_KEY`: 번역용 OpenAI API 키
- `OPENAI_MODEL`: 기본값 `gpt-5-mini`
- `OPENAI_TIMEOUT_MS`: OpenAI 요청 타임아웃(ms)
- `OPENAI_MAX_RETRIES`: OpenAI 재시도 횟수
- `OPENAI_RETRY_DELAY_MS`: OpenAI 재시도 기본 대기 시간(ms)
- `STATUS_UI_ENABLED`: 로컬 상태 페이지 활성화 여부, 기본값 `true`
- `STATUS_UI_HOST`: 상태 페이지 바인딩 주소, 기본값 `127.0.0.1`
- `STATUS_UI_PORT`: 상태 페이지 포트, 기본값 `4782`
- `MESSAGE_DEDUP_TTL_MS`: 같은 Discord 메시지를 다시 처리하지 않을 유지 시간(ms)

## 3. Discord 설정

Discord Developer Portal에서 bot을 만든 뒤 아래를 확인합니다.

- Bot token 발급
- `MESSAGE CONTENT INTENT` 활성화
- 필요한 서버에 bot 초대

Guild 채널 메시지를 읽으려면 bot이 해당 서버에 들어가 있어야 합니다.

## 4. Kakao 설정

Kakao Developers에서 앱을 만든 뒤 아래를 설정합니다.

1. `Kakao Login` 활성화
2. Redirect URI에 `.env`의 `KAKAO_REDIRECT_URI` 등록
3. `동의항목`에서 `talk_message` 권한 사용
4. `Product Link > Web`에 `https://discord.com` 도메인 등록
5. `KAKAO_WEB_URL`을 쓸 거라면 그 도메인도 함께 등록

그 다음 아래 명령으로 토큰을 발급합니다.

```bash
npm run auth:kakao
```

명령을 실행하면 콘솔에 로그인 URL이 출력됩니다. 브라우저에서 열고 동의를 마치면 `data/kakao-token.json` 파일이 생성됩니다.

## 5. 실행

```bash
npm start
```

정상적으로 붙으면 Discord 로그인 계정과 메시지 전달 로그가 콘솔에 표시됩니다.

상태 페이지가 켜져 있으면 브라우저에서 아래 주소로 현재 상태를 볼 수 있습니다.

```text
http://127.0.0.1:4782
```

## 필터링 동작

- bot 메시지는 무시합니다.
- `DISCORD_SELF_USER_IDS`에 넣은 사용자의 메시지는 카카오로 보내지 않습니다.
- 영어 비중이 낮은 메시지는 무시합니다.
- 이미지 파일과 gif 링크는 전달하지 않습니다.
- 메시지 본문과 이미지가 아닌 첨부 파일 URL만 전달합니다.
- 카카오 메시지 버튼은 원본 Discord 메시지로 바로 이동합니다.
- 카카오 기본 텍스트 템플릿 길이 제한 때문에 긴 메시지는 여러 개로 나눠 보냅니다.
- Discord 메시지는 큐에 넣어 순차 처리하며, 같은 메시지 ID는 일정 시간 동안 중복 처리하지 않습니다.
- gateway 이벤트를 놓친 경우를 대비해 text channel은 주기적으로 최근 메시지를 다시 확인합니다.
- 번역 결과에 `작성자`, `위치`, `메시지` 같은 메타데이터가 섞이면 자동으로 제거합니다.
- `DISCORD_ACTIVE_USER_IDS`를 설정하면, 그 사용자가 최근 같은 채널에서 메시지를 남긴 동안에는 카카오 전송을 잠시 억제합니다.

## 상태 UI

- 로컬 웹 UI에서 현재 연결 상태, 최근 전달/억제/에러 이벤트, 누적 카운트를 확인할 수 있습니다.
- JSON으로 보고 싶으면 `/api/status`를 열면 됩니다.
- 기본값은 `127.0.0.1:4782`라서 같은 맥에서만 열립니다.

## 메뉴바 트레이 앱

맥 메뉴바에서 브리지를 켜고 끄고 상태 페이지를 여는 작은 앱도 함께 빌드할 수 있습니다.

빌드:

```bash
npm run tray:build
```

빌드가 끝나면 아래 앱 번들이 생성됩니다.

```text
build/DiscordKakaoTray.app
```

실행하면 메뉴바에 `DK`가 생기고 아래 작업을 할 수 있습니다.

- 브리지 시작/중지
- 상태 UI 열기
- 브리지 로그 열기
- 프로젝트 폴더 열기

동작 방식:

- 로컬 상태 API가 이미 살아 있으면, 트레이 앱은 그 브리지를 `external`로 보고 중복 실행하지 않습니다.
- 상태 API가 안 보이면, 트레이 앱이 직접 `node src/index.js`를 띄워 관리합니다.
- 브리지 로그는 `~/Library/Logs/discord-kakao-translator/bridge.log`에 저장됩니다.

## 주의사항

- 이 코드는 Discord bot이 볼 수 있는 메시지만 처리합니다.
- 개인 테스트 bot이라도 Guild 채널 내용을 읽으려면 `MESSAGE CONTENT INTENT`를 켜야 합니다.
- Kakao `나에게 보내기`는 카카오 로그인과 권한 동의가 선행되어야 합니다.
- Discord bot은 사람이 현재 어떤 텍스트 채널 화면을 보고 있는지 정확히 알 수 없습니다. 그래서 `DISCORD_ACTIVE_USER_IDS`는 "최근 채널 활동" 기준의 best-effort 억제 방식입니다.
