# Yarong Balance Lab

Yarong Balance Lab은 타이쿤·방치형 게임의 밸런스 설정값을 찾는 웹 도구입니다. 개발자가 성장 시간, 재화 수급, 환생 시간, 업그레이드 간격 같은 목표를 입력하면, 경제 시뮬레이션과 자동 최적화로 그 목표에 맞는 설정값을 탐색합니다. 설치나 회원가입 없이 쓸 수 있고, 한국어와 영어를 지원하는 오픈소스 프로그램을 목표로 합니다.

> **현재 단계: P5.2 (시작 화면과 1분 체험).** 이전 단계 P5.1의 공개 전 검수 결과는 [docs/RELEASE_AUDIT.md](docs/RELEASE_AUDIT.md)에 있습니다. 앱은 시작 화면에서 열립니다. 처음 방문하면 1분 체험(폐품 공장 예제의 분류기 가격을 실제 자동 밸런싱으로 찾아보기)·새 프로젝트·가져오기를, 프로젝트가 있으면 최근 작업 목록을 먼저 보여 줍니다. P0 경제 시뮬레이션 엔진과 P1.5 자동 밸런싱 엔진 위에 작업 화면을 구현했습니다. 내 프로젝트, 게임 설계(구조도·표 편집, 되돌리기), 플레이어 설정, 플레이 결과(돈의 흐름, 가장 오래 기다린 구간·환생 전 회수·가격 시험·설비별 가격 영향 분석·플레이어 비교 포함), 자동 밸런싱(추천 알고리즘 자동 선택, 고급 설정에서 4종 직접 선택, Web Worker), 변경 전후 비교(적용·적용 되돌리기·별도 프로젝트 저장)를 초보자도 이해할 수 있는 용어와 도움말로 제공합니다. 화면은 한국어와 영어를 지원하며 브라우저 언어로 자동 시작하고(한국어 외에는 영어), 직접 고른 언어를 기억합니다. 예제 이름은 언어에 맞게 보이되 사용자가 바꾼 이름은 그대로 두며, 프로젝트는 브라우저 IndexedDB에 자동 저장되고 JSON으로 내보내고 가져올 수 있습니다. 로그인, 클라우드 저장, 원격 배포는 아직 없습니다.

## 실행

Node.js 22 이상이 필요합니다.

```bash
npm install
npm run dev        # http://localhost:5173/
npm test           # Vitest (엔진, 최적화, 작업 화면 UI 테스트)
node e2e/home.mjs  # 시작 화면·1분 체험 검증과 3개 해상도 스크린샷 (dev 서버 실행 중, Chrome 필요: CHROME=경로, BASE=URL)
node e2e/verify.mjs  # 브라우저 E2E 검증 (dev 서버 실행 중, Chrome 필요: CHROME=경로, BASE=URL)
node e2e/node-editor.mjs  # 노드 편집기 조작 검증 (같은 조건)
node e2e/i18n.mjs  # 언어 자동 선택·전환·영어 전체 흐름·영어 레이아웃 검증 (같은 조건)
node e2e/insight.mjs  # 플레이 결과 분석과 가격 시험 검증 (같은 조건)
node e2e/impact.mjs  # 설비별 가격 영향 분석, 진행률·중단·성능 검증 (같은 조건)
node e2e/player-compare.mjs  # 플레이어 비교 문장·차트·예외·레이아웃 검증 (같은 조건)
node e2e/perf-sim.mjs  # 설비 200개 플레이 결과 화면 성능 측정 (같은 조건)
node e2e/optimizer-cancel.mjs  # 자동 밸런싱 중단 반복 검증 (RUNS=10 기본, 같은 조건)
npm run build && node e2e/serve-pages.mjs  # GitHub Pages처럼 /yarong-balance-lab/ 하위 경로로 빌드 제공 (BASE=http://127.0.0.1:4173/yarong-balance-lab/ 로 위 E2E 실행)
npm run typecheck  # 엔진(DOM 없음), 앱, 테스트를 각각 타입 검사
npm run bench      # P0 요약 모드 성능 측정 (순수 Node)
npm run bench:opt  # P1 무작위 탐색 vs 유전 알고리즘 비교 (시드 20개)
npm run bench:tune   # P1.5 GA·DE 하이퍼파라미터 조정 (조정용 문제만)
npm run bench:study  # P1.5 최종 비교 (평가용 문제 13개, 시드 30개)
npm run build      # dist/ 생성 (상대 경로 기반이라 GitHub Pages 하위 경로에서도 동작)
```

## 구조

```text
src/engine/          순수 TypeScript 엔진. React·DOM·Node API에 의존하지 않음
  types.ts           모델, 옵션, 결과 타입과 단위 정의
  formulas.ts        가격, 배율, 수익, 환생 공식
  validation.ts      구조·범위·순환 선행 조건·오버플로 검증
  serialization.ts   JSON 직렬화와 복원 (키 순서 고정)
  compiled.ts        인덱스 기반 모델 뷰, 구매 가능 여부 판정
  strategies.ts      구매 전략 A, B, C, D(보조)
  simulator.ts       이벤트 기반 시뮬레이터
  rng.ts             시드 기반 PRNG (Mulberry32)
  examples.ts        가상 예제 모델 2종
src/optimizer/       P1 자동 밸런싱. 순수 TypeScript이며 P0 엔진의 simulate()만 사용
  types.ts           변수, 목표, 시나리오, 결과 타입
  variables.ts       변경 단위 격자(도메인), 원본을 보존하는 값 적용
  problem.ts         문제 검증, 사전 목표 충돌 검출
  evaluate.ts        정규화 오차, 가중 손실, 벌점, 후보 우선순위
  optimizer.ts       완전 탐색, 무작위 탐색, 유전 알고리즘, 캐시, 진행률·취소
  de.ts              차분 진화 (DE/rand/1/bin, 정수 격자 처리)
  diagnostics.ts     추천 설정 진단 (경계값, 무력화된 설비 등)
  presets.ts         독립 검산용 검증 문제 1~4
src/workers/         Web Worker와 클라이언트 (runId로 이전 실행 격리, terminate로 취소)
src/workspace/        P2 작업 화면 (src/main.tsx가 렌더링)
  model/             프로젝트 문서, 예제 기본 이름(builtinNames.ts), 편집 함수, 되돌리기 기록, JSON 입출력, 최적화 문제 구성
  store/             작업 공간 상태, IndexedDB 저장소, 최적화 실행기
  pages/             시작 화면(HomePage), 프로젝트, 경제 구조, 플레이어, 시뮬레이션, 자동 밸런싱, 결과 비교
  home.ts            시작 화면 판단 (자동으로 만든 예제와 사용자 프로젝트 구분, 최근 순서)
  trial.ts           1분 체험: 폐품 공장 예제에 자동 밸런싱(완전 탐색)을 그대로 실행
  ui/                공용 컨트롤, 아이콘, 차트
  i18n.ts            한국어/영어 문구 (키 일치·자리표시자는 tests/i18n.test.ts가 검사)
  locale.ts          지원 언어 목록, 브라우저 언어 자동 선택
  analysis.ts        플레이 결과 분석: 가장 긴 대기, 환생 전 회수, 가격 시험 비교
  impact.ts          설비별 가격 영향: 시험 가격, 결과 분류, 순위 (impactRunner.ts: 워커 실행·진행률·중단)
  playerCompare.ts   플레이어 비교: 결과 값 추출, 차이·변화율·속도, 구매 순서·설비·회차별 차이
  ui/chartData.ts    화면용 차트 데이터 축소 (실제 점만 사용, 극값·환생 지점 유지)
e2e/home.mjs         시작 화면·1분 체험 검증 (BalanceLab.html 시안이 있으면 같은 크기로 캡처해 비교)
e2e/verify.mjs       Playwright 브라우저 검증과 3개 해상도 스크린샷 (e2e/shots/, 커밋 제외)
e2e/node-editor.mjs  노드 편집기 선택·삭제·연결 해제 검증
e2e/i18n.mjs         언어 자동 선택·전환, 이름 보존, 영어 레이아웃 검증
e2e/insight.mjs      플레이 결과 분석(가장 긴 대기, 회수, 가격 시험) 검증
e2e/impact.mjs       설비별 가격 영향 분석 검증 (e2e/fixtures/stress-200.json: 설비 200개 성능 확인용 생성 모델)
e2e/player-compare.mjs  플레이어 비교 검증
e2e/perf-sim.mjs     큰 모델의 플레이 결과 화면 성능 측정
e2e/optimizer-cancel.mjs  자동 밸런싱 중단 반복 검증
e2e/serve-pages.mjs  하위 경로 정적 서버 (GitHub Pages 동작 확인용)
.github/workflows/ci.yml  CI: 타입 검사, 테스트, 빌드, 하위 경로 E2E (배포 없음)
tests/               Vitest
bench/benchmark.ts   P0 성능 측정
bench/optimizer-compare.ts  P1 알고리즘 비교
bench/problems.ts    P1.5 벤치마크 문제 (조정용 2개, 평가용 13개)
bench/tune.ts, bench/study.ts  P1.5 조정 및 최종 비교
docs/ENGINE_SPEC.md  계산 규칙, 단위, 전략 규칙, 동률 처리
docs/BENCHMARK.md    P0 성능 측정 기록
docs/OPTIMIZER_SPEC.md   P1 평가 함수, 알고리즘, 판정 규칙
docs/OPTIMIZER_REPORT.md P1 독립 검산 결과, 알고리즘 비교, 브라우저 검증
docs/REFERENCES.md       P1.5 문헌 및 공개 코드 조사
docs/ALGORITHM_REVIEW.md P1.5 엔진 점검, DE 설계, 권고
docs/BENCHMARK_RESULTS.md P1.5 벤치마크 결과와 재현 방법
docs/WORKSPACE.md        P2 작업 화면: 메뉴, 저장, 적용 규칙, 디자인 차이
```

`tsconfig.engine.json`(엔진과 최적화 모듈)은 `lib: ["ES2022"]`만 사용합니다. 따라서 엔진 코드에서 DOM API를 쓰면 타입 검사가 실패합니다.

## 엔진 사용 예

```ts
import { simulate, scrapInspiredExample } from './src/engine/index.ts';

const result = simulate(scrapInspiredExample.model, {
  strategy: { type: 'efficiency' },   // 'cheapest' | 'efficiency' | 'ordered' | 'random'
  recordMode: 'summary',              // 'detailed'면 timeline과 incomeSeries도 기록
  seed: 1,
});
console.log(result.summary.endReason, result.summary.totalSeconds);
```

계산 규칙은 [docs/ENGINE_SPEC.md](docs/ENGINE_SPEC.md)를 참고하세요.

## 자동 밸런싱 사용 예

```ts
import { runOptimization, OPTIMIZATION_PRESETS } from './src/optimizer/index.ts';

const problem = OPTIMIZATION_PRESETS[0].problem;                  // 검증 1: 분류기 가격 하나만 변경
const r = runOptimization(problem, { algorithm: 'exhaustive' });  // 'random' | 'genetic' | 'differential', seed, maxEvaluations …
console.log(r.outcome, r.changes);                                // optimal-in-space, sorter.baseCost 480 → 720
```

규칙은 [docs/OPTIMIZER_SPEC.md](docs/OPTIMIZER_SPEC.md), 검증 결과는 [docs/OPTIMIZER_REPORT.md](docs/OPTIMIZER_REPORT.md)를 참고하세요.

## 예제 모델

두 예제 모두 가상 모델이며, 실제 게임의 규칙이나 수치를 재현하지 않습니다.

- **폐품 공장 구조 참고 가상 예제** (`scrap-inspired`): 순차 해금되는 1회성 설비와 고정 환생 비용 구조만 참고했습니다. 설비 고정 생산량은 임의로 정한 값이고, 수익 배율은 ×1.6/×1.6/×1.6/×1.5입니다.
- **분기형 가상 타이쿤** (`branching-tycoon`): 구매 전략에 따라 결과가 달라지도록 설계한 모델입니다.

## 라이선스

아직 정하지 않았습니다. 공개 전에 결정할 예정입니다.
