// @vitest-environment jsdom
/**
 * Coverage moved from the retired P1 verification screen (src/App.tsx, src/ui/) to the workspace (P5.1):
 *  - every engine example, with each buying style, renders its real results on Play results (KO and EN);
 *  - every optimizer verification preset renders its finished run in the workspace result panel, with the
 *    verdict that matches the run (an exhaustive proof only when the whole space was evaluated), KO and EN.
 */
import './dom-setup.ts';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EXAMPLES, simulate, type StrategyConfig } from '../src/engine/index.ts';
import { OPTIMIZATION_PRESETS, runOptimization } from '../src/optimizer/index.ts';
import { Workspace } from '../src/workspace/Workspace.tsx';
import { WorkspaceProvider } from '../src/workspace/context.tsx';
import { DICTS, fill } from '../src/workspace/i18n.ts';
import { updatePlayer } from '../src/workspace/model/edit.ts';
import type { Lang, PlayerType, StoredRun } from '../src/workspace/model/project.ts';
import { ResultPanel } from '../src/workspace/pages/optimizer/ResultPanel.tsx';
import { MemoryStorage } from '../src/workspace/store/storage.ts';
import { WorkspaceStore } from '../src/workspace/store/workspaceStore.ts';

afterEach(() => cleanup());

async function ready(lang: Lang) {
  const store = new WorkspaceStore(new MemoryStorage(), { lang });
  render(<Workspace store={store} />);
  await screen.findByTestId('workspace');
  await waitFor(() => expect(store.getState().ready && store.current !== null).toBe(true));
  return store;
}

describe('engine examples on Play results (moved from the P1 screen)', () => {
  for (const ex of EXAMPLES)
    for (const lang of ['ko', 'en'] as const)
      for (const type of ['cheapest', 'efficiency', 'ordered'] as const)
        it(`${ex.id} · ${type} (${lang})`, async () => {
          const strategy: StrategyConfig = type === 'ordered' ? { type, plan: ex.orderedPlan } : { type };
          const expected = simulate(ex.model, { strategy });
          expect(expected.summary.endReason).toBe('goal-reached');
          const store = await ready(lang);
          act(() => {
            store.create(ex.id === 'branching-tycoon' ? 'branching' : 'scrap', 'x');
            store.edit((c) => ({ ...updatePlayer(c, c.players[0]!.id, { strategy, incomeMultiplier: 1 }), model: { ...ex.model, name: c.model.name } }));
            store.setUi({ simPlayerId: store.current!.players[0]!.id });
            store.setPage('simulation');
          });
          await waitFor(() => screen.getByTestId('sim-result'));
          const d = DICTS[lang];
          const goal = screen.getByTestId('metric-goal').textContent ?? '';
          expect(goal).not.toContain('—');
          expect(goal).toContain(expected.summary.totalSeconds.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ','));
          expect(screen.queryByTestId('sim-reason')).toBeNull(); // goal reached: no failure notice
          expect(screen.getByTestId('timeline-table').querySelectorAll('tbody tr').length).toBeGreaterThan(0);
          expect(document.body.textContent).toContain(d['page.simulation']);
        });
});

describe('optimizer verification presets in the workspace result panel (moved from the P1 screen)', () => {
  for (const p of OPTIMIZATION_PRESETS)
    it(`${p.id}`, () => {
      const settings = { algorithm: 'genetic' as const, seed: 1, maxEvaluations: 300 };
      const r = runOptimization(p.problem, settings);
      const players: PlayerType[] = p.problem.scenarios.map((s) => ({ id: s.id, name: s.name, strategy: s.strategy, incomeMultiplier: s.incomeMultiplier ?? 1, seed: s.seed ?? 1 }));
      const run = {
        startedAt: 0,
        finishedAt: 1,
        snapshot: { model: p.problem.baseModel, players, variables: p.problem.variables, targets: p.problem.targets },
        problem: p.problem,
        settings,
        result: r,
      } as unknown as StoredRun;
      for (const lang of ['ko', 'en'] as const) {
        const store = new WorkspaceStore(new MemoryStorage(), { lang });
        const { unmount } = render(
          <WorkspaceProvider store={store}>
            <ResultPanel run={run} />
          </WorkspaceProvider>,
        );
        const d = DICTS[lang];
        const vars = { unit: d.unitC, unitPs: d.unitCps };
        expect(screen.getByTestId('outcome').textContent).toBe(fill(d[`state.${r.outcome}` as keyof typeof d], vars));
        // a proof is only claimed when every combination was evaluated
        if (r.outcome === 'optimal-in-space') expect(r.evaluations + r.cacheHits).toBeGreaterThanOrEqual(r.totalCombinations ?? Infinity);
        expect(screen.getByTestId('opt-result').textContent).toContain(fill(d[`algo.${r.algorithm}` as keyof typeof d], vars));
        unmount();
      }
    });
});
