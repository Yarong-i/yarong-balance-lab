import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OPTIMIZATION_PRESETS, runOptimization } from '../src/optimizer/index.ts';
import { OptimizerTab, ResultView } from '../src/ui/OptimizerTab.tsx';
import { OPT_DICTS } from '../src/ui/optI18n.ts';

describe('optimizer tab renders', () => {
  it('initial tab', () => {
    expect(renderToString(<OptimizerTab lang="ko" />)).toContain('검증 1');
  });
  for (const p of OPTIMIZATION_PRESETS) {
    it(`${p.id} result view`, () => {
      const r = runOptimization(p.problem, { algorithm: 'genetic', seed: 1, maxEvaluations: 300 });
      for (const lang of ['ko', 'en'] as const) {
        const d = OPT_DICTS[lang];
        const html = renderToString(<ResultView r={r} problem={p.problem} d={d} lang={lang} />);
        expect(html).toContain(r.proven ? d.provenLabel : d.heuristicLabel);
        expect(html).toContain(d[`outcome.${r.outcome}`].replace(/&/g, '&amp;'));
      }
    });
  }
});
