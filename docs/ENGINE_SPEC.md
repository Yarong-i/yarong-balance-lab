# Yarong Balance Lab — P0 엔진 계산 규칙

엔진 버전 `0.1.0`, 모델 스키마 `schemaVersion: 1`. 이 문서가 엔진 동작의 기준이며, 코드(`src/engine/`)와 테스트(`tests/`)가 이 내용을 구현·검증합니다.

## 1. 단위

| 기호 | 의미 |
| --- | --- |
| C | 단일 재화 1단위 |
| s | 시뮬레이션 시간(초). 실제 실행 시간이 아님 |
| C/s | 초당 생산 재화 |
| × | 배율·증가율(무차원) |

숫자는 모두 JavaScript `number`(IEEE-754 배정밀도)입니다. 표현 가능한 최대값은 약 1.8×10³⁰⁸이며, 이를 넘으면 `numeric-overflow`로 종료합니다.

## 2. 모델 구조 (기획자 입력)

```text
EconomyModel
├─ schemaVersion: 1, id, name, description
├─ base
│   ├─ startingCurrency     C    ≥ 0   시작 재화이자, 재화 초기화 환생 후 재지급액
│   ├─ baseIncomePerSecond  C/s  ≥ 0   설비 없이 생산되는 기본 생산량
│   ├─ incomeMultiplier     ×    > 0   플레이어 수익 배율(기본 수익 배율)
│   ├─ maxSimulationSeconds s    > 0   시뮬레이션 최대 시간
│   └─ targetRebirths       정수 ≥ 1   목표 환생 횟수
├─ facilities[]
│   ├─ id (고유), name
│   ├─ baseCost            C   > 0   최초 구매 비용
│   ├─ costGrowth          ×   ≥ 1   레벨별 가격 증가 배율
│   ├─ maxLevel            정수 ≥ 1
│   ├─ incomePerLevel      C/s ≥ 0   레벨당 고정 생산량 증가
│   ├─ multiplierPerLevel  ×   > 0   레벨당 수익 배율 (1 = 효과 없음, 복리)
│   ├─ prerequisites[]     { facilityId, level ≥ 1 }   모두 충족해야 구매 가능
│   └─ purchasable         boolean
└─ rebirth
    ├─ firstCost        C  > 0   최초 환생 필요 금액
    ├─ costGrowth       ×  ≥ 1   환생별 필요 금액 증가 배율
    ├─ bonusPerRebirth  ×  ≥ 0   환생당 수익 보너스 (0.8 = +80%)
    ├─ resetCurrency    boolean
    └─ resetFacilities  boolean
```

구매 전략, 시드, 기록 모드는 모델이 아니라 `SimulationOptions`에 둡니다. 결과(`SimulationResult`)는 모델을 복사하지 않고 `input.modelId`로만 참조합니다.

## 3. 공식

**설비 가격.** `currentLevel`은 구매 직전 레벨이며, 0레벨에서의 첫 구매 비용은 `baseCost`입니다.
```text
cost(currentLevel) = baseCost × costGrowth ^ currentLevel
```

**설비 배율 (복리).**
```text
facilityMultiplier = multiplierPerLevel ^ level
```

**환생 배율 (가산식).**
```text
rebirthMultiplier = 1 + rebirthCount × bonusPerRebirth
```

**초당 수익.**
```text
incomePerSecond = (baseIncomePerSecond + Σ_i incomePerLevel_i × level_i)
                × Π_i multiplierPerLevel_i ^ level_i
                × rebirthMultiplier
                × incomeMultiplier
```

**환생 필요 금액.** `n`은 지금까지 완료한 환생 횟수입니다.
```text
rebirthCost(n) = firstCost × rebirthCostGrowth ^ n
```

**구매까지 대기 시간.**
```text
timeToAfford = 0                          (currency ≥ cost)
             = (cost − currency) / income (income > 0)
             = ∞                          (그 외)
```

**투자 회수 시간 (구매 시점 기준).**
```text
payback = cost / (incomeAfter − incomeBefore)
```
수익 증가가 0 이하면 `null`입니다(예: 아무것도 생산하지 않는 해금용 설비).

## 4. 구매 조건

설비 i는 아래 조건을 모두 만족할 때 구매할 수 있습니다(가격은 별도로 판단).
1. `purchasable = true`
2. `level_i < maxLevel`
3. 모든 선행 조건 `(facilityId, level)`에 대해 해당 설비 레벨이 `level` 이상

선행 조건은 그 설비의 **모든 레벨** 구매에 적용됩니다. 한 번에 1레벨씩 구매합니다.

## 5. 환생

- 발동 조건: `currency ≥ rebirthCost(rebirthCount)`.
- P0에서는 환생 시점을 전략이 정하지 않습니다. **조건을 충족하는 즉시 환생**합니다.
- `resetCurrency = true`: 보유 재화 전액이 사라지고(`lostOnRebirth`), `startingCurrency`가 다시 지급됩니다(`grantedOnReset`). 환생 비용을 따로 차감하지 않습니다.
- `resetCurrency = false`: 환생 비용만큼 지불하고(`spentOnRebirths`) 나머지는 유지합니다.
- `resetFacilities = true`: 모든 설비 레벨이 0으로 돌아갑니다.
- 환생 횟수와 환생 배율은 항상 유지됩니다.
- `rebirthCount = targetRebirths`가 되면 `goal-reached`로 종료합니다.

## 6. 이벤트 기반 시간 진행

수익은 이벤트와 이벤트 사이에서 일정하므로, 매 틱을 계산하지 않고 다음 이벤트 시점으로 바로 이동합니다.

```text
반복:
  1. rebirthCount ≥ targetRebirths            → 종료 goal-reached
  2. 재화·수익이 유한하지 않음                → 종료 numeric-overflow
  3. 처리한 이벤트 수 ≥ maxEvents             → 종료 event-limit
  4. currency ≥ rebirthCost                   → 즉시 환생, 1로
  5. 전략에 질의 → 설비 X 구매 또는 저축
  6. tRebirth = timeToAfford(currency, rebirthCost, income)
     tBuy     = timeToAfford(currency, cost(X), income)   (저축이면 ∞)
  7. next = min(tRebirth, tBuy)
       next = ∞                     → 종료 no-income
       time + next > maxSimSeconds  → 한도까지 진행 후 종료 time-limit
  8. 시간을 next만큼 진행 (currency += income × next)
  9. tRebirth ≤ tBuy 이면 환생, 아니면 구매. 즉 동시 발생 시 환생이 우선
```

- 시점이 `maxSimulationSeconds`와 정확히 같은 이벤트는 처리됩니다.
- 부동소수점 오차로 도착 시점에 잔액이 비용보다 아주 조금 모자라면, 부족분을 생산량으로 보정합니다. 이 때문에 재화 보존식이 깨지지 않습니다.
- 무한 루프 방지: `maxEvents`(기본 1,000,000) 상한을 둡니다. 가격이 0인 설비는 검증 단계에서 거부합니다.

## 7. 구매 전략

모든 전략은 **휴리스틱**이며, 수학적 최적해를 보장하지 않습니다. 환생은 5절 규칙을 따르며 전략이 결정하지 않습니다.

### A. 즉시 구매형 (`cheapest`)
- 지금 구매 가능한 설비 중 **다음 레벨 가격이 가장 싼 설비**를 목표로 삼고, 살 수 있을 때까지 기다렸다가 삽니다.
- 동률일 때는 `facilities` 배열 순서가 앞선 설비를 고릅니다.
- 구매 가능한 설비가 없으면 저축합니다.
- 환생이 늦어지더라도 구매합니다.

### B. 투자 효율형 (`efficiency`)
1. 레벨을 더 올릴 수 있는 각 설비 T에 대해, T를 1레벨 올리는 데 필요한 **구매 묶음**을 만듭니다. 묶음에는 빠진 선행 조건 레벨(전이적으로)이 의존 순서대로 포함됩니다.
2. 각 묶음에 대해 **목표 환생까지 남은 예상 시간**을 계산합니다.
   - 묶음 안의 각 구매에 대해 대기 시간과 구매 후 실제 수익 증가를 반영합니다.
   - 묶음 구매 뒤에는 추가 구매가 없다고 보고, 남은 환생을 모두 마칠 때까지의 시간을 더합니다. 이 계산에는 환생 초기화 규칙과 환생 배율이 적용됩니다.
   - 구매 비용이 환생 필요 금액 이상이면 그 구매보다 환생이 먼저 일어나므로 ∞로 처리합니다.
3. 저축만 할 때의 예상 시간(`saveTime`)도 같은 방식으로 계산합니다.
4. 가장 짧은 묶음 시간이 `saveTime × (1 − 1e-9)`보다 짧으면 그 묶음의 **첫 구매만** 실행합니다. 그렇지 않으면 저축합니다. 다음 이벤트 때 다시 평가합니다.
5. 동률일 때는 다음 순서로 고릅니다.
   1. 예상 시간이 짧은 묶음
   2. 첫 구매 가격이 싼 묶음
   3. 첫 구매 설비의 배열 순서가 앞선 묶음
   4. 목표 설비의 배열 순서가 앞선 묶음

이 방식은 구매 대기, 비용 회수, 환생까지 남은 시간, 해금 가치를 반영합니다. 하지만 한 단계 앞만 내다보는 탐욕 방식이고 이후 구매를 고려하지 않습니다. 실제로 분기형 예제에서는 C의 기본 계획이 B보다 빠릅니다.

### C. 지정 순서형 (`ordered`)
- 계획은 `[{ facilityId, level }, …]` 형식이며, 각 단계는 "이 설비를 해당 레벨까지 구매"를 뜻합니다.
- 위에서부터 훑어 **아직 충족하지 않은 첫 단계**를 현재 단계로 삼습니다.
  - 구매할 수 있으면 1레벨을 구매합니다.
  - 선행 조건 때문에 잠겨 있으면 저축합니다. 다음 단계로 건너뛰지 않으며, 경고 `plan-blocked:<id>`를 남깁니다.
- 모든 단계를 충족하면 환생을 위해 저축합니다.
- 설비를 초기화하는 환생 뒤에는 계획이 자연스럽게 1단계부터 다시 시작됩니다.
- 존재하지 않는 설비, `maxLevel`을 넘는 레벨, `purchasable = false`인 설비를 계획에 넣으면 검증 오류가 납니다.

### D. 무작위형 (`random`, 보조)
- 구매 가능한 설비 중 하나를 시드 기반 PRNG(Mulberry32)로 균등하게 고릅니다.
- 재현성 검증과 기준선 비교용입니다.

## 8. 검증과 종료 사유

`validateModel` / `validateOptions`는 아래 문제를 **경로와 코드**로 보고합니다.
- 타입 오류, 범위 오류, NaN·∞ 값
- 정수 위반, 스키마 버전 불일치
- 중복 id
- 존재하지 않는 선행 설비, 자기 자신을 요구하는 선행 조건, `maxLevel`을 넘는 선행 레벨
- 순환 선행 조건(예: `a → c → b → a`)
- 마지막 레벨 가격이나 목표 직전 환생 비용의 숫자 범위 초과

`simulate()`는 예외를 던지지 않습니다. 검증에 실패하면 `endReason: 'invalid-config'`와 `issues`를 반환합니다.

| endReason | 의미 |
| --- | --- |
| `goal-reached` | 목표 환생 횟수 달성 |
| `time-limit` | 최대 시간 안에 목표에 도달하지 못함 |
| `no-income` | 수익이 0이고 원하는 대상을 살 수 없어 진행이 멈춤 |
| `event-limit` | 이벤트 상한에 도달 |
| `numeric-overflow` | 재화·수익·가격 값이 유한하지 않음 |
| `invalid-config` | 모델 또는 옵션 검증 실패 |

## 9. 결과와 재화 보존

`summary`는 기록 모드와 관계없이 항상 같습니다(테스트로 검증). `detailed` 모드에서만 아래 두 항목이 추가됩니다.
- `timeline`: 구매, 환생, 종료 이벤트 목록
- `incomeSeries`: t = 0 시점과 각 이벤트 직후의 수익

**재화 보존식.**
```text
startingCurrency + produced + grantedOnReset
  = spentOnFacilities + spentOnRebirths + lostOnRebirth + finalCurrency
```
`summary.totals.conservationError`는 이 식의 상대 오차이며, 예제에서는 1e-15 수준입니다.

**대기 시간.**
- `waitSeconds`: 직전 이벤트(구매 또는 환생, 없으면 t = 0) 이후 흐른 시간
- 최대 대기 시간은 구매와 환생을 따로 집계합니다.
- 평균 대기 시간은 구매와 환생 이벤트 전체의 평균입니다.

## 10. 재현성

엔진 안에는 `Date`, `Math.random`, 전역 상태가 없습니다. 같은 모델, 옵션, 시드를 넣으면 JSON 결과가 바이트 단위까지 같습니다(테스트로 검증). 시드는 uint32입니다.
