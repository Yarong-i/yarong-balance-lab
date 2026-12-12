# 성능 측정 기록

- 측정일: 2026-12-12 (예제 수익 배율 수정 후 재측정)
- 환경: Node v22.24.0, win32/x64, 회사 PC
- 명령: `npm run bench`. 번들러 없이 순수 Node로 실행하므로, 엔진이 DOM에 의존하지 않는다는 점도 함께 확인됩니다.
- 조건: 요약 모드(`recordMode: 'summary'`)로 실행했습니다. 측정 전에 조합마다 200회씩 워밍업했습니다.
- 표의 `이벤트/회`는 한 번 실행할 때 처리한 구매·환생 이벤트 수입니다.

| 예제 | 전략 | 이벤트/회 | 실행 횟수 | 총 소요(ms) | 1회당(ms) |
| --- | --- | ---: | ---: | ---: | ---: |
| scrap-inspired | cheapest | 15 | 100 | 1.4 | 0.0139 |
| scrap-inspired | cheapest | 15 | 1,000 | 13.1 | 0.0131 |
| scrap-inspired | cheapest | 15 | 10,000 | 72.1 | 0.0072 |
| scrap-inspired | efficiency | 15 | 100 | 3.4 | 0.0343 |
| scrap-inspired | efficiency | 15 | 1,000 | 24.1 | 0.0241 |
| scrap-inspired | efficiency | 15 | 10,000 | 183.9 | 0.0184 |
| scrap-inspired | ordered | 15 | 100 | 1.1 | 0.0106 |
| scrap-inspired | ordered | 15 | 1,000 | 8.2 | 0.0082 |
| scrap-inspired | ordered | 15 | 10,000 | 67.9 | 0.0068 |
| branching-tycoon | cheapest | 356 | 100 | 14.7 | 0.1467 |
| branching-tycoon | cheapest | 356 | 1,000 | 146.2 | 0.1462 |
| branching-tycoon | cheapest | 356 | 10,000 | 1,491.0 | 0.1491 |
| branching-tycoon | efficiency | 224 | 100 | 44.4 | 0.4444 |
| branching-tycoon | efficiency | 224 | 1,000 | 445.0 | 0.4450 |
| branching-tycoon | efficiency | 224 | 10,000 | 4,457.7 | 0.4458 |
| branching-tycoon | ordered | 114 | 100 | 2.5 | 0.0252 |
| branching-tycoon | ordered | 114 | 1,000 | 26.9 | 0.0269 |
| branching-tycoon | ordered | 114 | 10,000 | 252.4 | 0.0252 |

기록 모드별 비용(branching-tycoon, cheapest, 1,000회):

| 기록 모드 | 소요(ms) |
| --- | ---: |
| summary | 146.8 |
| detailed | 196.2 |

상세 모드는 약 34% 느립니다.

## 해석

- 소요 시간은 실행 횟수에 거의 정확히 비례합니다. 1회당 비용이 일정하다는 뜻입니다.
- 투자 효율형(B)이 가장 느립니다. 매 결정마다 설비 수 × 묶음 길이 × 남은 환생 수만큼 계산하기 때문입니다.
- 추후 최적화 단계에서 수천~수만 회를 실행해야 한다면 다음을 적용할 수 있습니다.
  - Web Worker 병렬화
  - B 평가 결과 캐싱
  - 수익 증분 계산
