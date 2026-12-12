/** Human-readable labels for optimizer variables, metrics and targets (localized). */
import type { EconomyModel } from '../engine/index.ts';
import type { MetricRef, Target, VariableTarget } from '../optimizer/index.ts';
import type { T } from './context.tsx';
import type { DictKey } from './i18n.ts';
import type { PlayerType } from './model/project.ts';
import { num } from './format.ts';

export function varLabel(target: VariableTarget, model: EconomyModel, t: T): string {
  switch (target.kind) {
    case 'baseIncome':
      return t('b.baseIncomePerSecond');
    case 'rebirth':
      return `${t('opt.rebirthGroup')} · ${t(`r.${target.field}` as DictKey)}`;
    case 'facility': {
      const f = model.facilities.find((x) => x.id === target.facilityId);
      return `${f?.name ?? target.facilityId} · ${t(`f.${target.field}` as DictKey)}`;
    }
  }
}

/** Unit of a variable's value. */
export function varUnit(target: VariableTarget, t: T): string {
  const field = target.kind === 'baseIncome' ? 'baseIncome' : target.field;
  if (field === 'baseCost' || field === 'firstCost') return t('unitC');
  if (field === 'incomePerLevel' || field === 'baseIncome') return t('unitCps');
  if (field === 'costGrowth' || field === 'multiplierPerLevel') return t('unitX');
  return '';
}

export function metricLabel(m: MetricRef, model: EconomyModel, t: T): string {
  switch (m.kind) {
    case 'rebirthCumulativeTime':
      return t('metric.cumulativeN', { n: m.rebirth });
    case 'rebirthCycleTime':
      return t('metric.cycleN', { n: m.rebirth });
    case 'facilityFirstPurchase':
      return t('metric.firstPurchaseOf', { name: model.facilities.find((f) => f.id === m.facilityId)?.name ?? m.facilityId });
    default:
      return t(`metric.${m.kind}` as DictKey);
  }
}

export function metricUnit(m: MetricRef, t: T): string {
  return m.kind === 'purchaseCount' ? (t('sec') === '초' ? '회' : '') : t('sec');
}

export function conditionText(tg: Target, _t?: T): string {
  const u = (v: number | undefined) => num(v ?? null, 6);
  switch (tg.type) {
    case 'equal':
      return tg.tolerance ? `= ${u(tg.value)} ± ${u(tg.tolerance)}` : `= ${u(tg.value)}`;
    case 'atLeast':
      return `≥ ${u(tg.value)}`;
    case 'atMost':
      return `≤ ${u(tg.value)}`;
    case 'range':
      return `${u(tg.min)} ~ ${u(tg.max)}`;
  }
}

export function targetLabel(tg: Target, model: EconomyModel, players: PlayerType[], t: T): string {
  const pl = players.find((p) => p.id === tg.scenarioId)?.name ?? tg.scenarioId;
  return `${pl} · ${metricLabel(tg.metric, model, t)} ${conditionText(tg, t)}`;
}
