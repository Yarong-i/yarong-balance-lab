import { compileModel } from './compiled.ts';
import { facilityCost, incomePerSecond, rebirthCost, timeToAfford } from './formulas.ts';
import { createRng, normalizeSeed } from './rng.ts';
import { createStrategy } from './strategies.ts';
import type {
  EconomyModel,
  EndReason,
  FacilityStats,
  IncomePoint,
  RebirthCycle,
  SimulationOptions,
  SimulationResult,
  SimulationSummary,
  TimelineEvent,
  ValidationIssue,
} from './types.ts';
import { validateModel, validateOptions } from './validation.ts';

export const ENGINE_VERSION = '0.1.0';
export const DEFAULT_MAX_EVENTS = 1_000_000;

/**
 * Event-driven simulation.
 *
 * Instead of ticking every frame/second, the loop jumps straight to the next
 * moment something can happen. Each iteration:
 *   1. goal reached? → end 'goal-reached'
 *   2. rebirth requirement already met? → rebirth now (rebirth has priority)
 *   3. ask the strategy for its next target (buy facility X, or save)
 *   4. tRebirth = time until the rebirth requirement is met
 *      tBuy     = time until X is affordable (∞ when saving)
 *   5. next = min(tRebirth, tBuy); tie → rebirth
 *      next = ∞                      → end 'no-income'
 *      now + next > maxSimulationSeconds → advance to the limit, end 'time-limit'
 *   6. advance time by `next` (currency += income × next), apply the event.
 * Income is constant between events, so this is exact up to float rounding.
 */
export function simulate(model: EconomyModel, options: SimulationOptions): SimulationResult {
  const recordMode = options?.recordMode === 'detailed' ? 'detailed' : 'summary';
  const seed = normalizeSeed(options?.seed);
  const strategyType = options?.strategy?.type ?? 'cheapest';

  const issues: ValidationIssue[] = validateModel(model);
  if (issues.length === 0) issues.push(...validateOptions(model, options));
  if (issues.length > 0) {
    return invalidResult(model, recordMode, strategyType, seed, issues);
  }

  const detailed = recordMode === 'detailed';
  const cm = compileModel(model);
  const rng = createRng(seed);
  const strategy = createStrategy(cm, options.strategy);
  const maxEvents = options.maxEvents ?? DEFAULT_MAX_EVENTS;
  const { base, rebirth, facilities } = model;
  const F = facilities.length;
  const maxTime = base.maxSimulationSeconds;
  const target = base.targetRebirths;

  // --- mutable state ---------------------------------------------------------
  const levels = new Array<number>(F).fill(0);
  let time = 0;
  let currency = base.startingCurrency;
  let rebirthCount = 0;
  let income = incomePerSecond(model, levels, 0);

  // --- accounting --------------------------------------------------------------
  let produced = 0;
  let spentOnFacilities = 0;
  let spentOnRebirths = 0;
  let lostOnRebirth = 0;
  let grantedOnReset = 0;

  const purchaseCount = new Array<number>(F).fill(0);
  const firstPurchaseTime = new Array<number | null>(F).fill(null);
  const firstPayback = new Array<number | null>(F).fill(null);
  const totalSpent = new Array<number>(F).fill(0);
  const paybackSum = new Array<number>(F).fill(0);
  const paybackN = new Array<number>(F).fill(0);
  const cycles: RebirthCycle[] = [];

  const initialIncome = income;
  let peakIncome = income;
  let lastEventTime = 0;
  let cycleStart = 0;
  let cyclePurchases = 0;
  let eventCount = 0;
  let totalPurchases = 0;
  let waitSum = 0;
  let maxPurchaseWait = 0;
  let maxRebirthWait = 0;

  const timeline: TimelineEvent[] | null = detailed ? [] : null;
  const incomeSeries: IncomePoint[] | null = detailed ? [{ time: 0, incomePerSecond: income }] : null;
  let seq = 0;

  const advance = (dt: number): void => {
    if (dt <= 0) return;
    const gain = income * dt;
    currency += gain;
    produced += gain;
    time += dt;
  };
  /**
   * After jumping by (cost − currency) / income, float rounding can leave the
   * balance a hair below `cost`. The shortfall is credited as production so the
   * conservation identity still holds exactly.
   */
  const settle = (cost: number): void => {
    if (currency < cost) {
      produced += cost - currency;
      currency = cost;
    }
  };

  const doRebirth = (cost: number): void => {
    settle(cost);
    const wait = time - lastEventTime;
    const currencyBefore = currency;
    const incomeBefore = income;
    let lost = 0;
    if (rebirth.resetCurrency) {
      lost = currency;
      lostOnRebirth += currency;
      currency = base.startingCurrency;
      grantedOnReset += base.startingCurrency;
    } else {
      currency -= cost;
      spentOnRebirths += cost;
    }
    if (rebirth.resetFacilities) levels.fill(0);
    rebirthCount++;
    income = incomePerSecond(model, levels, rebirthCount);
    if (income > peakIncome) peakIncome = income;
    cycles.push({
      index: rebirthCount,
      startTime: cycleStart,
      endTime: time,
      durationSeconds: time - cycleStart,
      purchaseCount: cyclePurchases,
      cost,
      currencyLost: lost,
    });
    if (wait > maxRebirthWait) maxRebirthWait = wait;
    waitSum += wait;
    eventCount++;
    if (timeline) {
      timeline.push({
        type: 'rebirth',
        seq: seq++,
        time,
        rebirthIndex: rebirthCount,
        cost,
        currencyBefore,
        currencyLost: lost,
        currencyAfter: currency,
        waitSeconds: wait,
        incomeBefore,
        incomeAfter: income,
        cycleSeconds: time - cycleStart,
      });
      incomeSeries!.push({ time, incomePerSecond: income });
    }
    cycleStart = time;
    cyclePurchases = 0;
    lastEventTime = time;
  };

  const doPurchase = (i: number, cost: number): void => {
    settle(cost);
    const wait = time - lastEventTime;
    const incomeBefore = income;
    currency -= cost;
    spentOnFacilities += cost;
    levels[i]!++;
    income = incomePerSecond(model, levels, rebirthCount);
    if (income > peakIncome) peakIncome = income;
    const delta = income - incomeBefore;
    const payback = delta > 0 ? cost / delta : null;
    purchaseCount[i]!++;
    totalSpent[i]! += cost;
    if (firstPurchaseTime[i] === null) {
      firstPurchaseTime[i] = time;
      firstPayback[i] = payback;
    }
    if (payback !== null) {
      paybackSum[i]! += payback;
      paybackN[i]!++;
    }
    cyclePurchases++;
    totalPurchases++;
    if (wait > maxPurchaseWait) maxPurchaseWait = wait;
    waitSum += wait;
    eventCount++;
    if (timeline) {
      timeline.push({
        type: 'purchase',
        seq: seq++,
        time,
        facilityId: facilities[i]!.id,
        level: levels[i]!,
        cost,
        waitSeconds: wait,
        currencyAfter: currency,
        incomeBefore,
        incomeAfter: income,
        paybackSeconds: payback,
        rebirthCount,
      });
      incomeSeries!.push({ time, incomePerSecond: income });
    }
    lastEventTime = time;
  };

  let endReason: EndReason;
  for (;;) {
    if (rebirthCount >= target) {
      endReason = 'goal-reached';
      break;
    }
    if (!Number.isFinite(currency) || !Number.isFinite(income) || !Number.isFinite(produced)) {
      endReason = 'numeric-overflow';
      break;
    }
    if (eventCount >= maxEvents) {
      endReason = 'event-limit';
      break;
    }
    const rCost = rebirthCost(rebirth, rebirthCount);
    if (currency >= rCost) {
      doRebirth(rCost);
      continue;
    }

    const decision = strategy.decide({ cm, levels, currency, income, rebirthCount, rng });
    const tRebirth = timeToAfford(currency, rCost, income);
    let tBuy = Infinity;
    let buyIndex = -1;
    let buyCost = 0;
    if (decision.kind === 'buy') {
      buyIndex = decision.index;
      buyCost = facilityCost(facilities[buyIndex]!, levels[buyIndex]!);
      if (!Number.isFinite(buyCost)) {
        endReason = 'numeric-overflow';
        break;
      }
      tBuy = timeToAfford(currency, buyCost, income);
    }

    const next = Math.min(tRebirth, tBuy);
    if (next === Infinity) {
      endReason = 'no-income';
      break;
    }
    if (time + next > maxTime) {
      advance(maxTime - time);
      time = maxTime;
      endReason = 'time-limit';
      break;
    }
    advance(next);
    if (tRebirth <= tBuy) doRebirth(rCost);
    else doPurchase(buyIndex, buyCost);
  }

  if (timeline) timeline.push({ type: 'end', seq: seq++, time, reason: endReason });

  const facilityStats: FacilityStats[] = facilities.map((f, i) => ({
    facilityId: f.id,
    purchaseCount: purchaseCount[i]!,
    firstPurchaseTime: firstPurchaseTime[i]!,
    totalSpent: totalSpent[i]!,
    firstPaybackSeconds: firstPayback[i]!,
    averagePaybackSeconds: paybackN[i]! > 0 ? paybackSum[i]! / paybackN[i]! : null,
  }));

  const inflow = base.startingCurrency + produced + grantedOnReset;
  const outflow = spentOnFacilities + spentOnRebirths + lostOnRebirth + currency;
  const summary: SimulationSummary = {
    goalReached: endReason === 'goal-reached',
    endReason,
    totalSeconds: time,
    rebirthCount,
    targetRebirths: target,
    rebirths: cycles,
    facilities: facilityStats,
    totals: {
      startingCurrency: base.startingCurrency,
      produced,
      spentOnFacilities,
      spentOnRebirths,
      lostOnRebirth,
      grantedOnReset,
      finalCurrency: currency,
      conservationError: Number.isFinite(inflow) ? Math.abs(inflow - outflow) / Math.max(1, inflow) : NaN,
    },
    waits: {
      maxPurchaseWaitSeconds: maxPurchaseWait,
      maxRebirthWaitSeconds: maxRebirthWait,
      averageWaitSeconds: eventCount > 0 ? waitSum / eventCount : 0,
    },
    income: { initial: initialIncome, final: income, peak: peakIncome },
    purchaseCount: totalPurchases,
    eventCount,
    warnings: [...strategy.warnings].sort(),
  };

  return {
    engineVersion: ENGINE_VERSION,
    recordMode,
    input: { modelId: model.id, strategy: strategyType, seed },
    issues: [],
    summary,
    timeline,
    incomeSeries,
  };
}

function invalidResult(
  model: unknown,
  recordMode: 'detailed' | 'summary',
  strategy: SimulationResult['input']['strategy'],
  seed: number,
  issues: ValidationIssue[],
): SimulationResult {
  const id = typeof model === 'object' && model !== null && typeof (model as { id?: unknown }).id === 'string'
    ? (model as { id: string }).id
    : '';
  return {
    engineVersion: ENGINE_VERSION,
    recordMode,
    input: { modelId: id, strategy, seed },
    issues,
    summary: {
      goalReached: false,
      endReason: 'invalid-config',
      totalSeconds: 0,
      rebirthCount: 0,
      targetRebirths: 0,
      rebirths: [],
      facilities: [],
      totals: {
        startingCurrency: 0,
        produced: 0,
        spentOnFacilities: 0,
        spentOnRebirths: 0,
        lostOnRebirth: 0,
        grantedOnReset: 0,
        finalCurrency: 0,
        conservationError: 0,
      },
      waits: { maxPurchaseWaitSeconds: 0, maxRebirthWaitSeconds: 0, averageWaitSeconds: 0 },
      income: { initial: 0, final: 0, peak: 0 },
      purchaseCount: 0,
      eventCount: 0,
      warnings: [],
    },
    timeline: recordMode === 'detailed' ? [] : null,
    incomeSeries: recordMode === 'detailed' ? [] : null,
  };
}
