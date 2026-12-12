// @vitest-environment jsdom
import './dom-setup.ts';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/workspace/Workspace.tsx';
import { DICTS } from '../src/workspace/i18n.ts';
import { updateFacility } from '../src/workspace/model/edit.ts';
import { contentOf } from '../src/workspace/model/project.ts';
import { MemoryStorage } from '../src/workspace/store/storage.ts';
import { WorkspaceStore } from '../src/workspace/store/workspaceStore.ts';

afterEach(() => cleanup());

async function mount(lang: 'ko' | 'en' = 'ko') {
  const store = new WorkspaceStore(new MemoryStorage(), { lang });
  render(<Workspace store={store} />);
  await screen.findByTestId('workspace');
  await waitFor(() => expect(store.getState().ready && store.current !== null).toBe(true));
  act(() => {
    store.edit((c) => updateFacility(c, 'sorter', { baseCost: 640 }));
    store.setPage('simulation');
  });
  await screen.findByTestId('impact');
  return store;
}
const text = (id: string) => (screen.getByTestId(id).textContent ?? '').replace(/\s+/g, ' ').trim();
const analyse = async () => {
  fireEvent.click(screen.getByTestId('impact-run'));
  await screen.findByTestId('impact-result');
};
const nav = (id: string) => fireEvent.click(screen.getByTestId(`nav-${id}`));

describe('which prices have the biggest impact (P3.2)', () => {
  it('Korean: 10 % lower by default, ranked rows, the example sentence and the caveat', async () => {
    await mount();
    expect(text('impact-direction')).toContain('가격 인하');
    expect((screen.getByTestId('impact-percent') as HTMLInputElement).value).toBe('10');
    expect((screen.getByTestId('impact-metric') as HTMLSelectElement).value).toBe('firstRebirth');
    expect(screen.queryByTestId('impact-result')).toBeNull(); // nothing runs until the button is pressed
    await analyse();
    expect(text('impact-lead')).toBe('분류기 가격을 10% 낮추면 첫 환생이 2.67초 빨라집니다. 시험한 설비 중 첫 환생 시간에 가장 큰 영향을 줬습니다.');
    expect(text('impact-note')).toContain('각 설비의 가격만 따로 바꿔 계산한 결과입니다. 여러 가격을 함께 바꾸면 결과가 달라질 수 있습니다.');
    const rows = within(screen.getByTestId('impact-table')).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual(['impact-row-sorter', 'impact-row-furnace', 'impact-row-final-unit', 'impact-row-compressor']);
    const sorter = text('impact-row-sorter');
    for (const s of ['640원', '576원', '86.23초', '83.57초', '2.67초 빨라짐', '\u22123.09%']) expect(sorter).toContain(s);
    expect(text('impact-row-compressor')).toContain('0.70초 빨라짐');
    expect(screen.getByTestId('impact-row-sorter').getAttribute('data-dir')).toBe('faster');
    expect(screen.queryByTestId('impact-other')).toBeNull();
    // no jargon on the screen
    expect(screen.getByTestId('impact').textContent).not.toMatch(/민감도|편미분/);
  });

  it('"Details" sends the facility and tested price to "What if the price were different?" — the project stays at 640', async () => {
    const store = await mount();
    const before = JSON.stringify(contentOf(store.current!));
    const tick = store.getState().historyTick;
    const undoable = store.canUndo();
    await analyse();
    fireEvent.click(screen.getByTestId('impact-detail-furnace'));
    await screen.findByTestId('whatif-result');
    expect((screen.getByTestId('whatif-facility') as HTMLSelectElement).value).toBe('furnace');
    expect((screen.getByTestId('whatif-price') as HTMLInputElement).value).toBe('1575');
    expect(text('whatif-lead')).toBe('용광로 첫 구매 가격을 바꾸면(1,750원 → 1,575원) 첫 환생이 1.95초 빨라집니다.');
    expect(text('whatif-original')).toContain('용광로 가격: 1,750원');
    // nothing written to the project or its undo history
    expect(JSON.stringify(contentOf(store.current!))).toBe(before);
    expect(store.getState().historyTick).toBe(tick);
    expect(store.canUndo()).toBe(undoable);
    expect(store.current!.model.facilities.find((f) => f.id === 'sorter')!.baseCost).toBe(640);
  });

  it('changing the percentage does not run; an invalid percentage blocks the button', async () => {
    await mount();
    await analyse();
    const lead = text('impact-lead');
    fireEvent.click(within(screen.getByTestId('impact-quick')).getByText('20%'));
    expect(text('impact-lead')).toBe(lead);
    expect(text('impact-settings-changed')).toContain('10% 인하 기준');
    fireEvent.click(within(screen.getByTestId('impact-direction')).getByText('가격 인상'));
    fireEvent.change(screen.getByTestId('impact-percent'), { target: { value: '0' } });
    expect(text('impact-percent-error')).toBe('0보다 큰 비율을 입력하세요.');
    expect((screen.getByTestId('impact-run') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId('impact-percent'), { target: { value: '2000' } });
    expect(text('impact-percent-error')).toBe('가격 인상은 최대 1000%까지 시험할 수 있습니다.');
    fireEvent.click(within(screen.getByTestId('impact-direction')).getByText('가격 인하'));
    fireEvent.change(screen.getByTestId('impact-percent'), { target: { value: '100' } });
    expect(text('impact-percent-error')).toBe('가격 인하는 100% 미만이어야 합니다.');
    // a raise is computed, not mirrored
    fireEvent.click(within(screen.getByTestId('impact-direction')).getByText('가격 인상'));
    fireEvent.change(screen.getByTestId('impact-percent'), { target: { value: '10' } });
    await analyse();
    await waitFor(() => expect(text('impact-lead')).toBe('분류기 가격을 10% 올리면 첫 환생이 2.67초 늦어집니다. 시험한 설비 중 첫 환생 시간에 가장 큰 영향을 줬습니다.'));
    expect(screen.getByTestId('impact-row-sorter').getAttribute('data-dir')).toBe('slower');
  });

  it('a model change marks the analysis as from before; leaving the page keeps it; another project does not see it', async () => {
    const store = await mount();
    await analyse();
    act(() => store.edit((c) => updateFacility(c, 'compressor', { baseCost: 80 })));
    await screen.findByTestId('impact-stale');
    nav('economy');
    nav('simulation');
    await screen.findByTestId('impact-result');
    expect(screen.getByTestId('impact-stale')).toBeTruthy();
    expect(text('impact-lead')).toContain('분류기 가격을 10% 낮추면');
    act(() => {
      store.create('scrap', 'B');
      store.setPage('simulation');
    });
    await screen.findByTestId('impact');
    expect(screen.queryByTestId('impact-result')).toBeNull();
  });

  it('stopping a run shows no partial results', async () => {
    await mount();
    fireEvent.click(screen.getByTestId('impact-run'));
    fireEvent.click(screen.getByTestId('impact-stop'));
    await screen.findByTestId('impact-stopped');
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('impact-result')).toBeNull();
    expect(screen.getByTestId('impact-run')).toBeTruthy();
  });

  it('English wording', async () => {
    await mount('en');
    expect(screen.getByTestId('impact').querySelector('h2')!.textContent).toBe('Which prices have the biggest impact?');
    await analyse();
    expect(text('impact-lead')).toBe('Lowering Sorter’s price by 10% makes the first rebirth 2.67 s sooner — the biggest effect on the first rebirth among the facilities tested.');
    expect(text('impact-row-sorter')).toContain('2.67 s sooner');
  });
});

describe('manual results survive leaving the page (P3.2)', () => {
  it('with auto-recalculation off, the result stays after visiting another menu and is marked outdated after an edit', async () => {
    const store = await mount();
    await waitFor(() => expect(screen.getByTestId('metric-first').textContent).toContain('86.23'));
    fireEvent.click(screen.getByTestId('sim-auto')); // auto off: keeps the current result
    nav('economy');
    act(() => store.edit((c) => updateFacility(c, 'sorter', { baseCost: 480 })));
    nav('simulation');
    await waitFor(() => expect(screen.getByTestId('metric-first').textContent).toContain('86.23'));
    await waitFor(() => expect(text('sim-state')).toBe(DICTS.ko['sim.outdated']));
    expect(screen.getByTestId('insight-stale')).toBeTruthy();
    // another project with auto off has no result of its own and never shows this one
    act(() => {
      store.create('scrap', 'B');
      store.setUi({ simAuto: false });
      store.setPage('simulation');
    });
    await waitFor(() => expect(text('sim-state')).toBe(DICTS.ko['sim.notRun']));
    expect(screen.queryByTestId('sim-result')).toBeNull();
  });
});
