// @vitest-environment jsdom
/**
 * P5.2 start screen and quick trial, through the real store and the real Workspace component.
 */
import './dom-setup.ts';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/workspace/Workspace.tsx';
import { exportProject } from '../src/workspace/model/io.ts';
import { createProject, type ProjectDoc } from '../src/workspace/model/project.ts';
import { MemoryStorage, type ProjectStorage } from '../src/workspace/store/storage.ts';
import { WorkspaceStore } from '../src/workspace/store/workspaceStore.ts';

afterEach(() => cleanup());

const text = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();

async function mountHome(storage: ProjectStorage = new MemoryStorage(), lang: 'ko' | 'en' = 'ko') {
  const store = new WorkspaceStore(storage, { lang, view: 'home' });
  render(<Workspace store={store} />);
  const home = await screen.findByTestId('home');
  return { store, home, storage };
}

function own(name: string, updatedAt: number, template: 'blank' | 'scrap' | 'players' = 'blank'): ProjectDoc {
  const p = createProject(template, 'ko', name, updatedAt - 10);
  return { ...p, updatedAt };
}

function stored(...docs: ProjectDoc[]): MemoryStorage {
  const s = new MemoryStorage();
  for (const d of docs) s.projects.set(d.id, structuredClone(d));
  return s;
}

/** Everything the user has stored, for "nothing changed" checks. */
const snapshot = (s: MemoryStorage) => JSON.stringify([...s.projects.values()].sort((a, b) => a.id.localeCompare(b.id)));

describe('start screen: which layout', () => {
  it('first visit: quick trial, new project and import; the auto-created sample does not count as a project', async () => {
    const { store, home } = await mountHome();
    expect(home.getAttribute('data-variant')).toBe('first');
    expect(store.getState().projects).toHaveLength(1); // the sample the workspace always had
    expect(screen.queryByTestId('home-recent')).toBeNull();
    expect(text(home)).toContain('게임 밸런스 설계하기');
    expect(text(screen.getByTestId('home-hero'))).toContain('첫 환생까지 79.57초.');
    expect(text(screen.getByTestId('home-hero'))).toContain('90초에 맞추려면 얼마가 좋을까요?');
    expect(screen.getByTestId('trial-open')).toBeTruthy();
    expect(screen.getByTestId('new-project')).toBeTruthy();
    expect(screen.getByTestId('import-btn')).toBeTruthy();
    // no mockup-only controls or internal wording
    expect(text(home)).not.toMatch(/시안|첫 방문|다시 방문|P0|P1/);
  });

  it('returning user: recent projects (last modified first, at most 5) with real facility, player and first-rebirth values', async () => {
    const docs = [own('하나', 100), own('둘', 600, 'players'), own('셋', 300), own('넷', 500), own('다섯', 200), own('여섯', 400)];
    const storage = stored(...docs);
    const before = snapshot(storage);
    const { home } = await mountHome(storage);
    expect(home.getAttribute('data-variant')).toBe('returning');
    const items = screen.getAllByTestId('home-project');
    expect(items.map((x) => text(within(x).getByTestId('home-project-name')))).toEqual(['둘', '넷', '여섯', '셋', '다섯']);
    expect(text(items[0]!)).toContain('설비 4개 · 플레이어 2명');
    expect(text(items[1]!)).toContain('설비 0개 · 플레이어 1명');
    expect(text(screen.getByTestId('home-recent'))).toContain('프로젝트 6개');
    expect(text(screen.getByTestId('home-all'))).toContain('모든 프로젝트 보기 (6개)');
    // first rebirth and the step chart come from the engine
    await waitFor(() => expect(text(within(items[0]!).getByTestId('home-project-first'))).toBe('79.57초'));
    expect(within(items[0]!).getByTestId('home-mini').querySelector('path')!.getAttribute('d')).toMatch(/^M2 [\d.]+H/);
    expect(text(within(items[1]!).getByTestId('home-project-first'))).toBe('1,000.00초'); // blank: 1 per second, rebirth cost 1000
    expect(text(screen.getByTestId('home-hero'))).toContain('첫 환생 시간을 90초로 맞춰 볼까요?');
    expect(snapshot(storage)).toBe(before);
  });

  it('never shows the first-visit layout while stored projects are still loading', async () => {
    const mine = own('내 게임', 1000);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const inner = stored(mine);
    const slow: ProjectStorage = {
      kind: 'memory',
      loadAll: async () => {
        await gate;
        return inner.loadAll();
      },
      putProject: (p) => inner.putProject(p),
      deleteProject: (id) => inner.deleteProject(id),
      putMeta: (m) => inner.putMeta(m),
    };
    const store = new WorkspaceStore(slow, { lang: 'ko', view: 'home' });
    render(<Workspace store={store} />);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('home')).toBeNull();
    act(() => release());
    const home = await screen.findByTestId('home');
    expect(home.getAttribute('data-variant')).toBe('returning');
  });

  it('stored data from before P5.3 (no recorded origin): shown as the user’s project, never hidden, nothing changed', async () => {
    const legacy = createProject('scrap', 'ko', undefined, 1234) as Partial<ProjectDoc> & ProjectDoc;
    delete legacy.builtinNames;
    delete legacy.nameKey;
    const storage = stored(legacy);
    storage.meta = { schemaVersion: 1, currentId: legacy.id, lang: 'ko', page: 'simulation' } as MemoryStorage['meta'];
    const before = snapshot(storage);
    const { home, store } = await mountHome(storage);
    // the app cannot tell whether the user made this one: it is listed, not hidden behind the first-visit screen
    expect(home.getAttribute('data-variant')).toBe('returning');
    expect(screen.getAllByTestId('home-project')).toHaveLength(1);
    expect(store.getState().projects.map((p) => p.id)).toEqual([legacy.id]);
    expect(store.getState().projects[0]!.origin).toBeUndefined();
    expect(snapshot(storage)).toBe(before);

    cleanup();
    const edited = structuredClone(legacy);
    edited.model.facilities[0]!.baseCost = 11;
    edited.updatedAt = 5000;
    const s2 = stored(edited);
    const r2 = await mountHome(s2);
    expect(r2.home.getAttribute('data-variant')).toBe('returning');
    expect(screen.getAllByTestId('home-project')).toHaveLength(1);
    expect(r2.store.getState().projects[0]!.model.facilities[0]!.baseCost).toBe(11);
  });
});

describe('project origin (P5.3)', () => {
  it('empty storage: the auto-created sample is recorded as such and stored; first visit layout', async () => {
    const storage = new MemoryStorage();
    const { store, home } = await mountHome(storage);
    expect(home.getAttribute('data-variant')).toBe('first');
    await act(() => store.flush());
    expect([...storage.projects.values()].map((p) => p.origin)).toEqual(['auto-sample']);
  });

  it('a project the user makes from the same sample, left unchanged, is the user’s own (returning layout after reload)', async () => {
    const storage = new MemoryStorage();
    const { store } = await mountHome(storage);
    fireEvent.click(screen.getByTestId('new-project'));
    const dlg = await screen.findByTestId('dlg-new');
    fireEvent.click(within(dlg).getByTestId('tpl-scrap'));
    fireEvent.click(within(dlg).getByTestId('new-create'));
    await screen.findByTestId('workspace');
    expect(store.current!.origin).toBe('created');
    await act(() => store.flush());
    cleanup();
    const again = await mountHome(storage);
    expect(again.home.getAttribute('data-variant')).toBe('returning');
    expect(screen.getAllByTestId('home-project')).toHaveLength(2);
  });

  it('duplicate, import and JSON round trip: the origin is set by this browser, never read from a file', async () => {
    const storage = new MemoryStorage();
    const { store } = await mountHome(storage);
    const sample = store.getState().projects[0]!;
    expect(sample.origin).toBe('auto-sample');
    // a file exported from the untouched sample still says "auto-sample" inside, but importing it is a user action
    fireEvent.change(screen.getByTestId('import-file'), { target: { files: [new File([exportProject(sample)], 's.json', { type: 'application/json' })] } });
    const dlg = await screen.findByTestId('dlg-import');
    fireEvent.click(within(dlg).getByTestId('import-go'));
    await screen.findByTestId('workspace');
    expect(store.current!.origin).toBe('imported');
    expect(store.current!.id).not.toBe(sample.id);
    act(() => void store.duplicate(sample.id, 'copy'));
    expect(store.current!.origin).toBe('duplicated');
    expect(store.getState().projects.find((p) => p.id === sample.id)!.origin).toBe('auto-sample');
  });
});

describe('start screen: actions', () => {
  it('open goes to that project in the workspace; the brand button comes back', async () => {
    const a = own('앞', 100);
    const b = own('뒤', 900);
    const { store } = await mountHome(stored(a, b));
    fireEvent.click(within(screen.getAllByTestId('home-project')[1]!).getByTestId('home-open'));
    await screen.findByTestId('workspace');
    expect(store.getState().currentId).toBe(a.id);
    expect(store.getState().view).toBe('workspace');
    fireEvent.click(screen.getByTestId('go-home'));
    expect(await screen.findByTestId('home')).toBeTruthy();
  });

  it('view all projects opens the projects page', async () => {
    const docs = Array.from({ length: 6 }, (_, i) => own(`p${i}`, 100 + i));
    const { store } = await mountHome(stored(...docs));
    fireEvent.click(screen.getByTestId('home-all'));
    await screen.findByTestId('workspace');
    expect(store.getState().page).toBe('projects');
    expect(screen.getAllByTestId('project-card')).toHaveLength(6);
  });

  it('new project uses the existing dialog and opens the workspace', async () => {
    const { store } = await mountHome();
    fireEvent.click(screen.getByTestId('new-project'));
    const dlg = await screen.findByTestId('dlg-new');
    fireEvent.click(within(dlg).getByTestId('tpl-blank'));
    fireEvent.change(within(dlg).getByTestId('new-name'), { target: { value: '첫 게임' } });
    fireEvent.click(within(dlg).getByTestId('new-create'));
    await screen.findByTestId('workspace');
    expect(store.current!.name).toBe('첫 게임');
    expect(store.getState().projects).toHaveLength(2);
  });

  it('import uses the existing JSON import and opens the workspace', async () => {
    const { store } = await mountHome();
    const src = createProject('players', 'ko', '가져온 게임');
    fireEvent.change(screen.getByTestId('import-file'), { target: { files: [new File([exportProject(src)], 'g.json', { type: 'application/json' })] } });
    const dlg = await screen.findByTestId('dlg-import');
    fireEvent.click(within(dlg).getByTestId('import-go'));
    await screen.findByTestId('workspace');
    expect(store.current!.name).toBe('가져온 게임');
    expect(store.current!.players).toHaveLength(2);
  });

  it('language switch on the start screen', async () => {
    const { store } = await mountHome();
    fireEvent.click(within(screen.getByTestId('lang')).getByText('English'));
    expect(store.getState().lang).toBe('en');
    expect(text(screen.getByTestId('home'))).toContain('Design your game’s balance');
    expect(text(screen.getByTestId('home-hero'))).toContain('First rebirth takes 79.57 s.');
  });
});

describe('quick trial', () => {
  async function runGoal(goal: number) {
    const dlg = screen.getByTestId('dlg-trial');
    fireEvent.change(within(dlg).getByTestId('trial-goal'), { target: { value: String(goal) } });
    fireEvent.click(within(dlg).getByTestId('trial-run'));
    await waitFor(() => expect(dlg.getAttribute('data-step')).toBe('2'), { timeout: 5000 });
    return dlg;
  }

  it('step 1 shows the real current values; each goal gives the optimizer’s answer; closing stores nothing', async () => {
    const mine = own('내 게임', 1000);
    const storage = stored(mine);
    const { store } = await mountHome(storage);
    await act(() => store.flush());
    const before = snapshot(storage);
    const writes = storage.writes;
    fireEvent.click(screen.getByTestId('trial-open'));
    const dlg = screen.getByTestId('dlg-trial');
    expect(dlg.getAttribute('data-step')).toBe('1');
    expect(text(dlg)).toContain('폐품 공장 · 1 / 2');
    expect(text(dlg)).toContain('현재 분류기 가격은 480원, 첫 환생까지 79.57초가 걸려요.');
    expect(text(dlg)).toContain('±0.5초');
    expect(text(dlg)).toContain('240원~960원 · 10원씩');
    expect((within(dlg).getByTestId('trial-goal') as HTMLSelectElement).value).toBe('90');

    const cases: Array<[number, string, string, string]> = [
      [90, '480원 → 720원', '79.57초 → 89.57초', '목표 범위에 들어왔어요'],
      [85, '480원 → 600원', '79.57초 → 84.57초', '목표 범위에 들어왔어요'],
      [95, '480원 → 840원', '79.57초 → 94.57초', '목표 범위에 들어왔어요'],
      [80, '480원 → 480원', '79.57초 → 79.57초', '이미 목표 범위에 있어요'],
    ];
    for (const [goal, price, time, head] of cases) {
      await runGoal(goal);
      expect(text(within(dlg).getByTestId('trial-head'))).toBe(head);
      expect(text(within(dlg).getByTestId('trial-price'))).toBe(price);
      expect(text(within(dlg).getByTestId('trial-time'))).toBe(time);
      expect(text(within(dlg).getByTestId('trial-range'))).toBe(`${goal - 0.5}~${goal + 0.5}초 · 만족`);
      expect(text(within(dlg).getByTestId('trial-why'))).toContain(`73개 가격 중 3개가 목표 ${goal}초(±0.5초)를 만족`);
      expect(text(dlg)).toContain('폐품 공장 · 2 / 2');
      fireEvent.click(within(dlg).getByTestId('trial-again'));
      expect(dlg.getAttribute('data-step')).toBe('1');
    }
    expect(text(screen.getByTestId('dlg-trial'))).toContain('자동 밸런싱 실행');
    await runGoal(80);
    expect(text(within(dlg).getByTestId('trial-why'))).toContain('지금 가격 480원도 그중 하나예요');

    fireEvent.click(within(dlg).getByTestId('trial-close'));
    expect(screen.queryByTestId('dlg-trial')).toBeNull();
    await act(() => store.flush());
    expect(store.getState().projects.map((p) => p.id)).toEqual([mine.id]);
    expect(snapshot(storage)).toBe(before);
    expect(storage.writes).toBe(writes);
    expect(store.getState().view).toBe('home');
  });

  it('start with this example: a new project with the recommendation, opened in the workspace, kept after reload', async () => {
    const mine = own('내 게임', 1000);
    const storage = stored(mine);
    const keep = JSON.stringify(storage.projects.get(mine.id));
    const { store } = await mountHome(storage);
    fireEvent.click(screen.getByTestId('trial-open'));
    const dlg = await runGoal(90);
    fireEvent.click(within(dlg).getByTestId('trial-start'));
    await screen.findByTestId('workspace');
    const p = store.current!;
    expect(p.id).not.toBe(mine.id);
    expect(p.name).toBe('폐품 공장 · 목표 90초');
    expect(p.model.facilities.find((f) => f.id === 'sorter')!.baseCost).toBe(720);
    expect(p.optimizer.targets[0]).toMatchObject({ value: 90, tolerance: 0.5, type: 'equal' });
    expect(store.getState().page).toBe('simulation');
    await act(() => store.flush());
    expect(JSON.stringify(storage.projects.get(mine.id))).toBe(keep);
    expect(storage.projects.size).toBe(2);

    // reload: the same storage, a new store
    cleanup();
    const again = await mountHome(storage);
    expect(again.home.getAttribute('data-variant')).toBe('returning');
    const names = screen.getAllByTestId('home-project-name').map(text);
    expect(names[0]).toBe('폐품 공장 · 목표 90초');
    expect(names).toContain('내 게임');
    await waitFor(() => expect(text(screen.getAllByTestId('home-project-first')[0]!)).toBe('89.57초'));
  });

  it('first visit: the trial project joins the auto-created sample and the screen switches to the returning layout', async () => {
    const { store } = await mountHome();
    const sample = store.getState().projects[0]!.id;
    fireEvent.click(screen.getByTestId('trial-open'));
    const dlg = await runGoal(85);
    fireEvent.click(within(dlg).getByTestId('trial-start'));
    await screen.findByTestId('workspace');
    expect(store.getState().projects.map((p) => p.id)).toContain(sample);
    expect(store.current!.model.facilities.find((f) => f.id === 'sorter')!.baseCost).toBe(600);
    fireEvent.click(screen.getByTestId('go-home'));
    expect((await screen.findByTestId('home')).getAttribute('data-variant')).toBe('returning');
  });

  it('English', async () => {
    await mountHome(new MemoryStorage(), 'en');
    fireEvent.click(screen.getByTestId('trial-open'));
    const dlg = screen.getByTestId('dlg-trial');
    expect(text(dlg)).toContain('The sorter costs 480 coins now, and the first rebirth takes 79.57 s.');
    expect(text(dlg)).toContain('Scrap factory · 1 / 2');
    await runGoal(90);
    expect(text(within(dlg).getByTestId('trial-head'))).toBe('Within the goal range');
    expect(text(within(dlg).getByTestId('trial-price'))).toBe('480 coins → 720 coins');
    expect(text(within(dlg).getByTestId('trial-time'))).toBe('79.57 s → 89.57 s');
    expect(text(within(dlg).getByTestId('trial-range'))).toBe('89.5–90.5 s · met');
    expect(text(within(dlg).getByTestId('trial-why'))).toBe('3 of 73 prices meet the 90 s goal (±0.5 s). Of those, this one changes the current price the least.');
    expect(text(within(dlg).getByTestId('trial-start'))).toBe('Start with this example');
    expect(text(within(dlg).getByTestId('trial-again'))).toBe('Try another goal');
    expect(text(within(dlg).getByTestId('trial-close'))).toBe('Close');
  });
});
