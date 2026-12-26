# Daily Plank & Squat

혼자 운동할 때 매일 운동량을 기록하고 다음 날 목표를 정할 수 있는 한국어 웹 앱입니다. 휴대폰 홈 화면에 설치해 쓸 수 있습니다.

- 플랭크와 데드행은 타이머로 시간을 재고, 스쿼트·푸시업·덤벨 컬은 횟수를 입력합니다. 설정에서 운동 종목과 시작 전 대기 시간을 바꿀 수 있습니다.
- 날짜별 기록과 기간별 통계를 볼 수 있습니다. 앱은 최근 목표 달성 여부와 운동 기록으로 추정한 피로도를 바탕으로 내일의 목표와 추천 이유를 보여 줍니다.
- ‘Apple 건강에 기록’을 누르면 오늘 기록을 JSON 텍스트로 전달합니다. 기기에 이 데이터를 받아 처리할 Apple 단축어 `DailyPlankSquatToHealth`가 있어야 합니다.

**기록과 설정은 현재 브라우저의 `localStorage`에 저장합니다.** 기기 간에 자동으로 동기화하지 않습니다. 브라우저 데이터를 지우거나 기기를 바꾸기 전에 설정에서 JSON 백업을 내보내세요. 복원할 때는 기존 기록과 충돌하는 날짜를 확인하고 설정도 함께 복원할지 선택할 수 있습니다.

## 로컬에서 실행하기

Bun과 Node.js 22.19.0 이상이 필요합니다. 로컬 실행에 필요한 환경 변수나 비밀 키는 없습니다.

```sh
bun install --frozen-lockfile
bun run dev
```

터미널에 표시된 주소를 브라우저에서 열어 보세요.

## 테스트와 배포

- `bun test`로 테스트를 실행할 수 있습니다. `bun run precommit`은 테스트와 함께 린트, 타입 검사, 특정 테스트만 실행하도록 남긴 코드와 병합 충돌 표시까지 확인합니다.
- `bun run build`로 배포 파일을 `.cloudflare/output/`에 만들고 `bun run preview`로 확인하세요. `bun run preview:cf`는 앱을 다시 빌드한 뒤 Cloudflare CLI로 미리보기를 시작합니다.
- `bun run deploy --dry-run`으로 업로드 없이 빌드와 배포 설정을 확인하세요.
- 배포 권한이 있는 계정으로 `bun run cf login`을 실행한 뒤 `bun run deploy`를 실행하면 앱을 다시 빌드하고 [cloudflare.config.ts](cloudflare.config.ts)에 따라 Cloudflare Workers에 정적 파일을 배포합니다.
- Workers Builds에서는 빌드 명령을 `bun run build`로, 배포 명령을 `bun run cf deploy --prebuilt`로 설정하세요.

## 코드 구조

[src/app.tsx](src/app.tsx)에서 화면과 운동 상태를 연결합니다. 화면은 [components](src/components/), 타이머와 목표 추천 로직은 [models](src/models/), 기록·설정 저장과 백업은 [storage](src/storage/)에 있습니다.
