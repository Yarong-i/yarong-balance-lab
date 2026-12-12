// @vitest-environment jsdom
import './dom-setup.ts';
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/workspace/Workspace.tsx';
import { exportProject } from '../src/workspace/model/io.ts';
import { createProject } from '../src/workspace/model/project.ts';
import { setBase } from '../src/workspace/model/edit.ts';
import { IndexedDbStorage, MemoryStorage, type ProjectStorage } from '../src/workspace/store/storage.ts';
import { WorkspaceStore } from '../src/workspace/store/workspaceStore.ts';

afterEach(() => cleanup());

async function mount(storage: ProjectStorage = new MemoryStorage(), lang: 'ko' | 'en' = 'ko') {
  const store = new WorkspaceStore(storage, { lang });
  render(<Workspace store={store} />);
  await screen.findByTestId('workspace');
  await waitFor(() => expect(store.getState().ready && store.current !== null).toBe(true));
  return store;
}

const cards = () => screen.getAllByTestId('project-card');

describe('workspace shell & projects (P2-A)', () => {
  it('first launch selects the scrap example and shows its real first-rebirth time', async () => {
    const store = await mount();
    expect(store.current?.template).toBe('scrap');
    store.setPage('projects');
    await screen.findByTestId('project-list');
    expect(cards()).toHaveLength(1);
    // computed by the P0 engine (synchronous fallback in tests): 79.5675936493 → 79.57
    await waitFor(() => expect(cards()[0]!.textContent).toContain('79.57'));
  });

  it('creates, renames, duplicates and deletes (with confirmation) projects', async () => {
    const store = await mount();
    act(() => store.setPage('projects'));
    fireEvent.click(await screen.findByTestId('new-project'));
    const dlg = screen.getByTestId('dlg-new');
    fireEvent.click(within(dlg).getByTestId('tpl-blank'));
    fireEvent.change(within(dlg).getByTestId('new-name'), { target: { value: '빈 실험' } });
    fireEvent.click(within(dlg).getByTestId('new-create'));
    expect(cards()).toHaveLength(2);
    expect(store.current?.name).toBe('빈 실험');
    expect(store.current?.model.facilities).toHaveLength(0);

    fireEvent.click(screen.getByTestId('rename'));
    const name = within(screen.getByTestId('dlg-rename')).getByTestId('name-input');
    fireEvent.change(name, { target: { value: '' } });
    expect(within(screen.getByTestId('dlg-rename')).getByTestId('name-ok')).toHaveProperty('disabled', true);
    fireEvent.change(name, { target: { value: '이름 바뀜' } });
    fireEvent.click(within(screen.getByTestId('dlg-rename')).getByTestId('name-ok'));
    expect(store.current?.name).toBe('이름 바뀜');

    fireEvent.click(screen.getByTestId('duplicate'));
    fireEvent.click(within(screen.getByTestId('dlg-duplicate')).getByTestId('name-ok'));
    expect(cards()).toHaveLength(3);
    expect(store.current?.name).toBe('이름 바뀜 사본');

    const before = store.getState().projects.length;
    fireEvent.click(screen.getByTestId('delete'));
    expect(screen.getByTestId('dlg-delete').textContent).toContain('이름 바뀜 사본');
    expect(store.getState().projects.length).toBe(before); // nothing deleted before confirming
    fireEvent.click(within(screen.getByTestId('dlg-delete')).getByTestId('delete-ok'));
    expect(cards()).toHaveLength(2);
  });

  it('switches language ko ↔ en', async () => {
    const store = await mount();
    act(() => store.setPage('projects'));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('내 프로젝트');
    fireEvent.click(within(screen.getByTestId('lang')).getByText('English'));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('My projects');
    expect(document.documentElement.lang).toBe('en');
  });

  it('Ctrl+Z / Ctrl+Y undo and redo model edits, but not while typing in an input', async () => {
    const store = await mount();
    const base = store.current!.model.base.baseIncomePerSecond;
    act(() => store.edit((c) => setBase(c, 'baseIncomePerSecond', base + 5)));
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(store.current!.model.base.baseIncomePerSecond).toBe(base);
    fireEvent.keyDown(window, { key: 'y', ctrlKey: true });
    expect(store.current!.model.base.baseIncomePerSecond).toBe(base + 5);
    act(() => store.setPage('projects'));
    fireEvent.click(screen.getByTestId('rename'));
    const input = within(screen.getByTestId('dlg-rename')).getByTestId('name-input');
    fireEvent.keyDown(input, { key: 'z', ctrlKey: true });
    expect(store.current!.model.base.baseIncomePerSecond).toBe(base + 5);
    // the top-bar buttons do the same
    fireEvent.click(within(screen.getByTestId('dlg-rename')).getByText('취소'));
    fireEvent.click(screen.getByTestId('undo'));
    expect(store.current!.model.base.baseIncomePerSecond).toBe(base);
  });

  it('imports a project file; an id conflict needs an explicit overwrite confirmation', async () => {
    const store = await mount();
    act(() => store.setPage('projects'));
    const cur = store.current!;
    const edited = { ...cur, name: '파일 버전', model: { ...cur.model, base: { ...cur.model.base, baseIncomePerSecond: 42 } } };
    const file = new File([exportProject(edited)], 'x.yarong.json', { type: 'application/json' });
    fireEvent.change(screen.getByTestId('import-file'), { target: { files: [file] } });
    const dlg = await screen.findByTestId('dlg-import');
    expect(within(dlg).getByTestId('import-conflict')).toBeTruthy();
    fireEvent.click(within(dlg).getByTestId('import-overwrite'));
    expect(within(dlg).getByTestId('import-go')).toHaveProperty('disabled', true);
    fireEvent.click(within(dlg).getByTestId('import-confirm'));
    fireEvent.click(within(dlg).getByTestId('import-go'));
    expect(store.getState().projects).toHaveLength(1);
    expect(store.current!.model.base.baseIncomePerSecond).toBe(42);
    expect(store.current!.name).toBe('파일 버전');
  });

  it('rejects an invalid file and leaves existing projects untouched', async () => {
    const store = await mount();
    act(() => store.setPage('projects'));
    const snapshot = JSON.stringify(store.getState().projects);
    const bad = createProject('scrap', 'ko');
    bad.model.facilities[0]!.costGrowth = -1;
    for (const text of ['{ not json', JSON.stringify(bad)]) {
      fireEvent.change(screen.getByTestId('import-file'), { target: { files: [new File([text], 'bad.json')] } });
      const dlg = await screen.findByTestId('dlg-import');
      expect(within(dlg).getByTestId('import-error')).toBeTruthy();
      fireEvent.click(within(dlg).getByText('닫기', { selector: 'button.primary' }));
    }
    expect(JSON.stringify(store.getState().projects)).toBe(snapshot);
  });

  it('persists to IndexedDB and restores the last project and page after reload', async () => {
    const storage = new IndexedDbStorage();
    const s1 = await mount(storage);
    act(() => {
      s1.create('players', '다중 플레이어');
      s1.setPage('projects');
    });
    await act(() => s1.flush());
    expect(s1.getState().save.status).toBe('saved');
    expect(screen.getByTestId('save-state').textContent).toContain('저장됨');
    cleanup();
    const s2 = await mount(new IndexedDbStorage());
    expect(s2.current?.name).toBe('다중 플레이어');
    expect(s2.getState().page).toBe('projects');
    expect(s2.getState().projects).toHaveLength(2);
  });

  it('shows a save failure with a retry button and keeps the data', async () => {
    const storage = new MemoryStorage();
    const store = await mount(storage);
    await act(() => store.flush());
    storage.failWrites = true;
    act(() => store.rename(store.current!.id, '실패 테스트'));
    await act(() => store.flush());
    expect(screen.getByTestId('save-state').textContent).toContain('저장 실패');
    storage.failWrites = false;
    await act(async () => {
      fireEvent.click(screen.getByTestId('save-retry'));
      await store.flush();
    });
    expect(store.getState().save.status).toBe('saved');
    const { projects } = await storage.loadAll();
    expect(projects[0]!.name).toBe('실패 테스트');
  });
});
