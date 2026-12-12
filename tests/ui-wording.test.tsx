// @vitest-environment jsdom
// P2.2: beginner wording — help bubbles, automatic algorithm choice, plain-language issues, money flow, toast undo.
import './dom-setup.ts';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/workspace/Workspace.tsx';
import { setRebirth, updateFacility, updateVariable } from '../src/workspace/model/edit.ts';
import type { PageId } from '../src/workspace/model/project.ts';
import { MemoryStorage } from '../src/workspace/store/storage.ts';
import { WorkspaceStore } from '../src/workspace/store/workspaceStore.ts';

afterEach(() => cleanup());

async function mount(page: PageId, setup?: (s: WorkspaceStore) => void) {
  const store = new WorkspaceStore(new MemoryStorage(), { lang: 'ko' });
  render(<Workspace store={store} />);
  await screen.findByTestId('workspace');
  await waitFor(() => expect(store.getState().ready && store.current !== null).toBe(true));
  act(() => {
    setup?.(store);
    store.setPage(page);
  });
  return store;
}
const cellNumber = (testId: string) => Number(screen.getByTestId(testId).querySelectorAll('td')[1]!.textContent!.replace(/,/g, ''));

describe('help bubbles (P2.2)', () => {
  it('open on hover, keyboard focus and click; Esc and a second click close them', async () => {
    await mount('economy');
    const help = screen.getAllByTestId('help')[0]!;
    expect(help.getAttribute('aria-label')).toBeTruthy();
    expect(screen.queryByTestId('help-tip')).toBeNull();

    fireEvent.mouseEnter(help);
    expect(screen.getByTestId('help-tip').textContent!.length).toBeGreaterThan(10);
    fireEvent.mouseLeave(help);
    await waitFor(() => expect(screen.queryByTestId('help-tip')).toBeNull());

    fireEvent.focus(help);
    expect(screen.getByRole('tooltip')).toBeTruthy();
    expect(help.getAttribute('aria-describedby')).toBe(screen.getByRole('tooltip').id);
    fireEvent.blur(help);
    expect(screen.queryByTestId('help-tip')).toBeNull();

    fireEvent.click(help);
    expect(screen.getByTestId('help-tip')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('help-tip')).toBeNull();

    fireEvent.focus(help);
    fireEvent.click(help); // pin
    fireEvent.click(help); // unpin closes although the icon still has focus
    expect(screen.queryByTestId('help-tip')).toBeNull();
  });
});

describe('auto-balancing basics (P2.2)', () => {
  it('uses the recommended algorithm by default; advanced settings hold the manual choice and goal weights', async () => {
    const store = await mount('optimizer');
    expect(screen.queryByTestId('algorithm')).toBeNull();
    expect(screen.getByTestId('targets-advanced-note')).toBeTruthy();
    expect(within(screen.getByTestId('targets')).queryByText('중요도')).toBeNull();

    fireEvent.click(screen.getByTestId('advanced-toggle'));
    const select = screen.getByTestId('algorithm') as HTMLSelectElement;
    expect(select.disabled).toBe(true);
    expect(select.value).toBe('exhaustive');
    expect(within(screen.getByTestId('targets')).getByText('중요도')).toBeTruthy();
    expect(screen.queryByTestId('targets-advanced-note')).toBeNull();

    fireEvent.click(screen.getByTestId('auto-algorithm'));
    expect(store.current!.optimizer.autoAlgorithm).toBe(false);
    expect((screen.getByTestId('algorithm') as HTMLSelectElement).disabled).toBe(false);
    fireEvent.change(screen.getByTestId('algorithm'), { target: { value: 'genetic' } });
    expect(store.current!.optimizer.algorithm).toBe('genetic');
    expect(screen.getByTestId('algo-in-use').textContent).toContain('유전 알고리즘');
    expect(screen.getByTestId('recommend').textContent).toContain('직접 고른');
  });

  it('setup issues name the row and say how to fix it', async () => {
    await mount('optimizer', (s) => s.edit((c) => updateVariable(c, c.optimizer.variables[0]!.id, { min: 1000, max: 500 })));
    const row = screen.getAllByTestId('var-row')[0]!;
    expect(row.textContent).toContain('최솟값이 최댓값보다 큽니다. 두 값을 맞바꾸세요.');
    expect(row.textContent).not.toContain('min (1000)');
    expect((screen.getByTestId('opt-start') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('money flow (P2.2)', () => {
  it('money in equals money out plus money left; a money reset shows wiped and re-granted money, never a rebirth payment', async () => {
    const store = await mount('simulation');
    await waitFor(() => expect(screen.getByTestId('money-flow')).toBeTruthy());
    expect(store.current!.model.rebirth.resetCurrency).toBe(true);
    const start = cellNumber('money-start');
    const earned = cellNumber('money-earned');
    const granted = cellNumber('money-granted');
    const facilities = cellNumber('money-facilities');
    const rebirths = cellNumber('money-rebirths');
    const lost = cellNumber('money-lost');
    const final = cellNumber('money-final');
    expect(rebirths).toBe(0);
    expect(lost).toBeGreaterThan(0);
    expect(granted).toBe(start * store.current!.model.base.targetRebirths);
    expect(start + earned + granted).toBeCloseTo(facilities + rebirths + lost + final, 6);
    expect(cellNumber('money-in-total')).toBeCloseTo(cellNumber('money-out-total'), 6);
    expect(screen.getByTestId('money-check').textContent).toContain('일치합니다');
    expect(screen.getByTestId('money-flow').textContent).toContain('초기화');
    // the cycle table shows the money wiped at each rebirth
    expect(within(screen.getByTestId('cycle-table')).getByText('초기화로 사라진 돈')).toBeTruthy();

    act(() => store.edit((c) => setRebirth(c, 'resetCurrency', false)));
    await waitFor(() => expect(cellNumber('money-rebirths')).toBeGreaterThan(0));
    expect(cellNumber('money-lost')).toBe(0);
    expect(cellNumber('money-granted')).toBe(0);
    expect(cellNumber('money-in-total')).toBeCloseTo(cellNumber('money-out-total'), 6);
  });
});

describe('toast undo (P2.2)', () => {
  it('is disabled once another change follows the deletion', async () => {
    const store = await mount('economy', (s) => s.setUi({ editorMode: 'node', selectedFacilityId: null }));
    await waitFor(() => expect(screen.getAllByTestId('fnode')).toHaveLength(4));
    fireEvent.click(document.querySelector('.react-flow__node[data-id="final-unit"]') as HTMLElement);
    fireEvent.keyDown(document.body, { key: 'Delete' });
    const undo = screen.getByTestId('toast-undo') as HTMLButtonElement;
    expect(undo.getAttribute('aria-disabled')).toBe('false');
    expect(screen.queryByTestId('toast-reason')).toBeNull();
    act(() => store.edit((c) => updateFacility(c, 'compressor', { baseCost: 71 })));
    // P2.3: still focusable, with the reason as visible text tied to the button (touch and keyboard)
    const off = screen.getByTestId('toast-undo');
    expect(off.getAttribute('aria-disabled')).toBe('true');
    expect((off as HTMLButtonElement).disabled).toBe(false);
    const reason = screen.getByTestId('toast-reason');
    expect(reason.textContent).toContain('Ctrl+Z');
    expect(off.getAttribute('aria-describedby')).toBe(reason.id);
    fireEvent.click(screen.getByTestId('toast-undo'));
    expect(store.current!.model.facilities.map((f) => f.id)).not.toContain('final-unit');
  });
});
