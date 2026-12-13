/**
 * Start screen decisions: does the user have projects of their own, and which ones are recent.
 *
 * On a first visit the store creates the scrap-factory sample on its own (so the workspace is never empty). That
 * sample must not count as "the user's project". Since P5.3 every project records how it was made (`origin`): only
 * 'auto-sample' can be "not the user's", and only while it is untouched (not renamed, edited or optimized).
 * Projects saved before P5.3 carry no origin and always count as the user's own: when the app cannot tell, it
 * shows the user's projects rather than risk hiding one.
 */
import { canonical, createProject, type ProjectDoc } from './model/project.ts';

/** Project content without anything that depends on the language (names, description). */
function shape(p: Pick<ProjectDoc, 'model' | 'players' | 'optimizer' | 'currencyUnit'>): string {
  const model = { ...p.model, name: '', description: '', facilities: p.model.facilities.map((f) => ({ ...f, name: '' })) };
  return canonical({ model, players: p.players.map((x) => ({ ...x, name: '' })), optimizer: p.optimizer, unit: p.currencyUnit ?? '' });
}

let sampleShape: string | null = null;

/** The sample the store created on its own, still exactly as created (never edited, renamed or run). */
export function isUntouchedSample(p: ProjectDoc): boolean {
  if (p.origin !== 'auto-sample') return false;
  if (p.template !== 'scrap' || p.run || p.updatedAt !== p.createdAt || p.nameKey !== 'scrap') return false;
  sampleShape ??= shape(createProject('scrap', 'ko', undefined, 0));
  return shape(p) === sampleShape;
}

/** true when at least one project is the user's own (see isUntouchedSample). */
export function hasOwnProjects(projects: readonly ProjectDoc[]): boolean {
  return projects.some((p) => !isUntouchedSample(p));
}

/** Most recently modified first (ties: most recently created first). */
export function recentProjects(projects: readonly ProjectDoc[]): ProjectDoc[] {
  return [...projects].sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
}

/** Projects listed on the start screen; the rest are on the projects page. */
export const HOME_RECENT_MAX = 5;

/** The address keeps the view, so a reload stays in the workspace: "#workspace" = workspace, anything else = start screen. */
export const WORKSPACE_HASH = '#workspace';
export function viewFromHash(hash: string): 'home' | 'workspace' {
  return hash === WORKSPACE_HASH ? 'workspace' : 'home';
}
