import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App, Comparison, ResultTables, Timeline } from '../src/App.tsx';
import { EXAMPLES, simulate } from '../src/engine/index.ts';
import { DICTS } from '../src/ui/i18n.ts';

// Server-side render only: catches runtime errors in the verification screen without a browser.
describe('verification screen renders', () => {
  it('initial screen', () => {
    expect(renderToString(<App />)).toContain('Yarong Balance Lab');
  });

  for (const ex of EXAMPLES) {
    for (const lang of ['ko', 'en'] as const) {
      it(`${ex.id} results (${lang})`, () => {
        const t = DICTS[lang];
        const r = simulate(ex.model, { strategy: { type: 'efficiency' }, recordMode: 'detailed' });
        const rows = (['cheapest', 'efficiency', 'ordered'] as const).map((type) => ({
          type,
          result: simulate(ex.model, { strategy: type === 'ordered' ? { type, plan: ex.orderedPlan } : { type } }),
        }));
        const html = renderToString(
          <>
            <ResultTables r={r} model={ex.model} t={t} />
            <Timeline r={r} model={ex.model} t={t} />
            <Comparison rows={rows} t={t} />
          </>,
        );
        expect(html).toContain(t.timelineTitle);
        expect(html).toContain(t['reason.goal-reached']);
      });
    }
  }
});
