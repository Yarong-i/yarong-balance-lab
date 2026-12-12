import { describe, expect, it } from 'vitest';
import * as E from '../src/workspace/model/edit.ts';
import { contentOf, createProject } from '../src/workspace/model/project.ts';
import { commit, createHistory, undo } from '../src/workspace/model/history.ts';

const sample = () => {
  let c = contentOf(createProject('scrap', 'ko')); // compressor ← sorter ← furnace ← final-unit
  c = E.addTarget(c);
  c = E.updateTarget(c, 't-2', { metric: { kind: 'facilityFirstPurchase', facilityId: 'sorter' } });
  return c;
};
const pre = (c: ReturnType<typeof sample>, id: string) => c.model.facilities.find((f) => f.id === id)?.prerequisites.map((p) => p.facilityId);

describe('removeElements (P2.1 node editor deletion)', () => {
  it('an explicit link removes only that prerequisite and keeps both facilities', () => {
    const c = sample();
    const { content, report } = E.removeElements(c, [], [{ source: 'sorter', target: 'furnace' }]);
    expect(content.model.facilities).toHaveLength(4);
    expect(pre(content, 'furnace')).toEqual([]);
    expect(pre(content, 'sorter')).toEqual(['compressor']);
    expect(content.optimizer).toEqual(c.optimizer);
    expect(content.players).toEqual(c.players);
    expect(report).toMatchObject({ facilities: 0, links: 1, prerequisites: 0, planSteps: 0, variables: 0, targets: 0 });
  });

  it('a facility removal reuses the reference clean-up and counts links in both directions', () => {
    const c = sample();
    const { content, report } = E.removeElements(c, ['sorter'], []);
    expect(content).toEqual(E.removeFacility(c, 'sorter').content);
    // sorter requires compressor (1) and furnace requires sorter (1)
    expect(report).toEqual({ facilities: 1, links: 0, prerequisites: 2, planSteps: 1, variables: 1, targets: 1, names: ['분류기'] });
  });

  it('bulk removal never counts a link twice and ignores links of removed facilities', () => {
    const c = sample();
    const { content, report } = E.removeElements(
      c,
      ['compressor', 'sorter'],
      [
        { source: 'compressor', target: 'sorter' }, // attached to removed facilities
        { source: 'furnace', target: 'final-unit' },
      ],
    );
    expect(content.model.facilities.map((f) => f.id)).toEqual(['furnace', 'final-unit']);
    expect(pre(content, 'final-unit')).toEqual([]);
    expect(report.facilities).toBe(2);
    expect(report.links).toBe(1);
    expect(report.prerequisites).toBe(2); // compressor→sorter once, sorter→furnace once
  });

  it('unknown ids and missing links change nothing', () => {
    const c = sample();
    const { content, report } = E.removeElements(c, ['nope'], [{ source: 'final-unit', target: 'compressor' }]);
    expect(content).toBe(c);
    expect(report.facilities + report.links).toBe(0);
  });

  it('one bulk removal is one undo step that restores positions, values, links and settings exactly', () => {
    const c = sample();
    let h = createHistory(c);
    h = commit(h, E.removeElements(c, ['sorter', 'final-unit'], [{ source: 'compressor', target: 'sorter' }]).content);
    expect(h.present.model.facilities).toHaveLength(2);
    h = undo(h);
    expect(h.present).toEqual(c);
    expect(h.present.layout['sorter']).toEqual(c.layout['sorter']);
    expect(h.past).toHaveLength(0);
  });

  it('link ids round-trip', () => {
    expect(E.parseLinkId(E.linkId({ source: 'a', target: 'b' }))).toEqual({ source: 'a', target: 'b' });
    expect(E.parseLinkId('nonsense')).toBeNull();
  });
});
