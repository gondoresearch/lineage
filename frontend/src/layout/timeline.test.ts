import { describe, expect, it } from 'vitest';
import { MARKER_NEUTRAL } from './colors';
import { makeWs } from './fixture';
import { layoutLanes } from './lanes';
import { indexWorkspace } from './model';
import { computeTimeline, countFit, placeText, R, ranks, segmentText, STACK, stackRoom } from './timeline';
import { eventScale, IDENTITY, NUDGE, timeScale } from './xscale';

/** Slots for dates that each have one milestone (rank 0). */
const day0 = (ds: string[]) => ds.map((date) => ({ date, rank: 0 }));

const TODAY = '2026-01-01';

const ws = makeWs({
  groups: [{ id: 'g' }],
  projects: [
    { id: 'a', group: 'g' },
    { id: 'b', group: 'g', from: 'a.2' },
    { id: 'c', group: 'g' },
    { id: 'd', group: 'g' },
  ],
  milestones: [
    { id: 'a.1', date: '2025-01-01', state: 'drafting' },
    { id: 'a.2', date: '2025-03-01', state: 'review' },
    { id: 'a.3', date: '2025-06-01', state: 'drafting' },
    { id: 'a.4', date: '2025-12-01', state: 'review', planned: true }, // overdue
    { id: 'a.5', date: '2026-06-01', state: 'done', planned: true }, // future
    { id: 'b.1', date: '2025-04-01', state: 'drafting' },
    { id: 'b.2', date: '2025-05-01', state: 'done' }, // merged into c, waiting on nobody
    { id: 'c.1', date: '2025-02-01', state: 'review' },
    { id: 'c.2', date: '2025-07-01', state: 'review', merges: ['b.2'] },
    { id: 'd.1', date: '2025-08-01', state: 'done' },
    { id: 'd.2', date: '2025-08-01', state: 'done' }, // same day as d.1
  ],
  references: [
    { id: 'r1', type: 'builds-on', from: 'd.1', to: 'a.3', color: null, description: '' },
    { id: 'r2', type: 'companion', from: 'a.1', to: 'a.3', color: null, description: '' },
  ],
});
const idx = indexWorkspace(ws);
const lanes = layoutLanes(idx);
const dates = ws.milestones.map((m) => m.at.slice(0, 10));

for (const [name, xs] of [
  ['time', timeScale(ws.milestones.map((m) => ({ date: m.at.slice(0, 10), rank: ranks(idx).get(m.id)! })), TODAY, 1000)],
  ['event', eventScale(ws.milestones.map((m) => ({ date: m.at.slice(0, 10), rank: ranks(idx).get(m.id)! })), TODAY, 1000)],
] as const) {
  describe(`computeTimeline (${name} scale)`, () => {
    const g = computeTimeline(idx, lanes, xs, { k: 1.5, x: -20 }, TODAY);
    const node = (id: string) => g.nodes.find((n) => n.id === id)!;
    const dist = (x: number, y: number, id: string) => Math.hypot(x - node(id).x, y - node(id).y);

    it('places nodes on their lanes', () => {
      expect(node('b.1').y).toBe(lanes.y.get('b'));
      expect(node('a.1').x).toBeLessThan(node('a.2').x);
    });

    it('edge endpoints sit on the edge of their nodes', () => {
      expect(g.edges.length).toBe(4);
      for (const e of g.edges) {
        expect(dist(e.x1, e.y1, e.from)).toBeCloseTo(R, 6);
        expect(dist(e.x2, e.y2, e.to)).toBeCloseTo(R, 6);
        expect(e.path.startsWith(`M${Math.round(e.x1 * 100) / 100},${Math.round(e.y1 * 100) / 100}`)).toBe(true);
        expect(e.path.endsWith(`${Math.round(e.x2 * 100) / 100},${Math.round(e.y2 * 100) / 100}`)).toBe(true);
      }
    });

    it('fork and merge edges leave vertically and enter horizontally', () => {
      const fork = g.edges.find((e) => e.kind === 'fork')!;
      expect([fork.from, fork.to]).toEqual(['a.2', 'b.1']);
      expect(fork.x1).toBe(node('a.2').x); // leaves through the bottom
      expect(fork.y2).toBe(node('b.1').y); // enters through the side
      const merge = g.edges.find((e) => e.kind === 'merge')!;
      expect([merge.from, merge.to]).toEqual(['b.2', 'c.2']);
    });

    it('references carry their type style; only directed ones get an arrow', () => {
      const r1 = g.edges.find((e) => e.id === 'r1')!;
      const r2 = g.edges.find((e) => e.id === 'r2')!;
      expect([r1.line, r1.arrow, r1.opacity]).toEqual(['dashed', true, 1]);
      expect([r2.line, r2.arrow, r2.opacity]).toEqual(['dotted', false, 0.5]);
      expect([r1.from, r1.to]).toEqual(['d.1', 'a.3']);
    });

    it('segments stop at node edges and use the earlier state', () => {
      const s = g.segments.find((s) => s.from === 'a.1')!;
      expect(s.x1).toBeCloseTo(node('a.1').x + R, 6);
      expect(s.x2).toBeCloseTo(node('a.2').x - R, 6);
      expect([s.line, s.faded]).toEqual(['solid', false]);
      expect(g.segments.find((s) => s.from === 'a.2')!.line).toBe('dashed');
      expect(g.segments.every((s) => s.opacity === 1)).toBe(true);
      expect(g.edges.filter((e) => e.kind !== 'reference').every((e) => e.opacity === 1)).toBe(true);
    });

    it('fades segments to future planned milestones, starting at today', () => {
      const toFuture = g.segments.find((s) => s.from === 'a.4')!;
      expect(toFuture.faded).toBe(true);
      expect(toFuture.x1).toBeCloseTo(Math.max(node('a.4').x + R, g.todayX), 6);
      expect(toFuture.x2).toBeCloseTo(node('a.5').x - R, 6);
    });

    it('breaks head → today around an overdue planned milestone instead of crossing it', () => {
      const pieces = g.segments.filter((s) => s.from === 'a.3');
      expect(pieces.map((s) => s.faded)).toEqual([false, false]);
      expect(pieces[0].x1).toBeCloseTo(node('a.3').x + R, 6);
      expect(pieces[0].x2).toBeCloseTo(node('a.4').x - R, 6);
      expect(pieces[1].x1).toBeCloseTo(node('a.4').x + R, 6);
      expect(pieces[1].x2).toBe(g.todayX);
      // no segment of any lane passes through a node
      for (const s of g.segments) {
        for (const n of g.nodes.filter((n) => n.y === s.y)) {
          expect(n.x + R <= s.x1 + 1e-6 || n.x - R >= s.x2 - 1e-6).toBe(true);
        }
      }
    });

    it('fades the segment to an overdue planned milestone when nobody is waited on', () => {
      const ws2 = structuredClone(ws);
      ws2.milestones.find((m) => m.id === 'a.3')!.state = 'done';
      const idx2 = indexWorkspace(ws2);
      const g2 = computeTimeline(idx2, layoutLanes(idx2), xs, { k: 1.5, x: -20 }, TODAY);
      const s = g2.segments.filter((s) => s.from === 'a.3');
      expect(s.map((x) => x.faded)).toEqual([true]);
      expect(s[0].x2).toBeCloseTo(g2.nodes.find((n) => n.id === 'a.4')!.x - R, 6);
    });

    it('draws head → today only when waiting on someone and not merged', () => {
      const toToday = (p: string) => g.segments.filter((s) => s.project === p && !s.faded && s.x2 === g.todayX);
      expect(toToday('a').map((s) => [s.from, s.line])).toEqual([['a.3', 'solid']]);
      expect(toToday('c').map((s) => [s.from, s.line])).toEqual([['c.2', 'dashed']]);
      expect(toToday('b')).toEqual([]); // merged
      expect(toToday('d')).toEqual([]); // waiting on nobody
    });

    it('marks planned and overdue milestones', () => {
      expect([node('a.4').planned, node('a.4').overdue]).toEqual([true, true]);
      expect([node('a.5').planned, node('a.5').overdue]).toEqual([true, false]);
    });

    it('separates same-day milestones of a project', () => {
      expect(node('d.2').x).toBeGreaterThan(node('d.1').x);
    });
  });
}

describe('line opacity', () => {
  it("segments take their state's opacity", () => {
    const ws2 = structuredClone(ws);
    ws2.states.find((s) => s.id === 'review')!.opacity = 0.4;
    const idx2 = indexWorkspace(ws2);
    const g = computeTimeline(idx2, layoutLanes(idx2), timeScale(day0(dates), TODAY, 1000), IDENTITY, TODAY);
    expect(g.segments.find((s) => s.from === 'a.2')!.opacity).toBe(0.4); // a.2 is in review
    expect(g.segments.find((s) => s.from === 'a.1')!.opacity).toBe(1);
  });
});

describe('filtered lanes', () => {
  it('drops edges to hidden projects', () => {
    const L = layoutLanes(idx, (p) => p !== 'b');
    const g = computeTimeline(idx, L, timeScale(day0(dates), TODAY, 1000), IDENTITY, TODAY);
    expect(g.edges.filter((e) => e.kind !== 'reference')).toEqual([]);
    expect(g.nodes.some((n) => n.project === 'b')).toBe(false);
  });
});

describe('kind size and markers', () => {
  const ws3 = makeWs({
    groups: [{ id: 'g' }],
    projects: [{ id: 'a', group: 'g' }, { id: 'b', group: 'g', from: 'a.1' }],
    kinds: [
      { id: 'draft', shape: 'open-circle' },
      { id: 'big', shape: 'filled-star', size: 1.5 },
      { id: 'small', shape: 'triangle', size: 0.5 },
    ],
    milestones: [
      { id: 'a.1', date: '2025-01-01', kind: 'big', markers: ['flag', 'gone'] },
      { id: 'a.2', date: '2025-03-01', kind: 'small' },
      { id: 'b.1', date: '2025-04-01' },
    ],
    references: [{ id: 'r', type: 'builds-on', from: 'b.1', to: 'a.2', color: null, description: '' }],
    markers: [{ id: 'flag', name: 'deadline', icon: 'flag', color: null, description: '' }],
  });
  const idx3 = indexWorkspace(ws3);
  const g = computeTimeline(idx3, layoutLanes(idx3), timeScale(day0(ws3.milestones.map((m) => m.at.slice(0, 10))), TODAY, 1000), IDENTITY, TODAY);
  const node = (id: string) => g.nodes.find((n) => n.id === id)!;

  it('scales the node radius by the kind size', () => {
    expect([node('a.1').r, node('a.2').r, node('b.1').r]).toEqual([R * 1.5, R * 0.5, R]);
  });

  it('stops lines at each node’s own radius', () => {
    const s = g.segments.find((x) => x.from === 'a.1' && x.to === 'a.2')!;
    expect(s.x1).toBeCloseTo(node('a.1').x + R * 1.5, 6);
    expect(s.x2).toBeCloseTo(node('a.2').x - R * 0.5, 6);
    for (const e of g.edges) {
      const a = node(e.from);
      const b = node(e.to);
      expect(Math.hypot(e.x1 - a.x, e.y1 - a.y)).toBeCloseTo(a.r, 6);
      expect(Math.hypot(e.x2 - b.x, e.y2 - b.y)).toBeCloseTo(b.r, 6);
    }
  });

  it('resolves markers (unknown ids skipped) with the neutral marker colour', () => {
    expect(node('a.1').markers).toEqual([{ id: 'flag', icon: 'flag', color: MARKER_NEUTRAL, name: 'deadline' }]);
    expect(node('a.2').markers).toEqual([]);
  });
});

describe('line thickness and text', () => {
  const ws4 = makeWs({
    groups: [{ id: 'g' }],
    projects: [{ id: 'a', group: 'g' }, { id: 'b', group: 'g', from: 'a.1' }],
    states: [
      { id: 'drafting', line: 'solid', waiting_on: 'me', line_width: 4, text: 'writing', text_align: 'left', text_position: 'below' },
      { id: 'review', line: 'dashed', waiting_on: 'others', text: 'a very long text that cannot fit on a short segment' },
    ],
    milestones: [
      { id: 'a.1', date: '2025-01-01', state: 'drafting' },
      { id: 'a.2', date: '2025-06-01', state: 'review' },
      { id: 'a.3', date: '2025-06-20', state: 'drafting' },
      { id: 'b.1', date: '2025-02-01', state: 'review', merges: [] },
    ],
    references: [
      { id: 'r', type: 'builds-on', from: 'b.1', to: 'a.2', color: null, description: '', text: 'uses Lemma 2', text_align: 'right', text_position: 'middle' },
      { id: 'q', type: 'companion', from: 'a.1', to: 'a.3', color: null, description: '' },
    ],
    settings: { fork_color: null, merge_color: null, fork_width: 3, merge_width: 1.8, kind_size: 1, marker_size: 1, count_size: 1 },
  });
  const idx4 = indexWorkspace(ws4);
  const g = computeTimeline(idx4, layoutLanes(idx4), timeScale(day0(ws4.milestones.map((m) => m.at.slice(0, 10))), TODAY, 1000), IDENTITY, TODAY);

  it('takes widths from the state, the reference type and the fork/merge settings', () => {
    expect(g.segments.find((s) => s.from === 'a.1')!.width).toBe(4);
    expect(g.segments.find((s) => s.from === 'a.2')!.width).toBe(2.5);
    expect(g.edges.find((e) => e.kind === 'fork')!.width).toBe(3);
    expect(g.edges.find((e) => e.id === 'r')!.width).toBe(1.4);
  });

  it('places state text along the segment, below a thick line, left aligned', () => {
    const s = g.segments.find((x) => x.from === 'a.1')!;
    expect(s.label).toEqual({ text: 'writing', x: s.x1 + 4, y: s.y + 4 / 2 + 10, anchor: 'start', baseline: 'auto', angle: 0, size: 10 });
  });

  it('hides state text that does not fit, and shows none when unset', () => {
    expect(g.segments.find((x) => x.from === 'a.2' && x.to === 'a.3')!.label).toBeNull(); // short segment, long text
    expect(segmentText('', 0, 500, 0, 2, 'center', 'above')).toBeNull();
    expect(segmentText('ok', 0, 100, 10, 2, 'center', 'above')).toEqual({ text: 'ok', x: 50, y: 10 - 1 - 3, anchor: 'middle', baseline: 'auto', angle: 0, size: 10 });
  });

  it('places reference text along the line: right = near `to`, middle = on the line', () => {
    const e = g.edges.find((x) => x.id === 'r')!;
    expect(e.label!.text).toBe('uses Lemma 2');
    expect(e.label!.baseline).toBe('central');
    expect(e.label!.x).toBeCloseTo(e.x1 + (e.x2 - e.x1) * 0.85, 6);
    expect(e.label!.y).toBeCloseTo(e.y1 + (e.y2 - e.y1) * 0.85, 6);
    expect(g.edges.find((x) => x.id === 'q')!.label).toBeNull();
  });
});

describe('reference text orientation', () => {
  const at = { x: 100, y: 100 };

  it('horizontal: level whatever the line direction', () => {
    const t = placeText('x', at, { x: 1, y: 1 }, 2, 'above', 'horizontal');
    expect([t.angle, t.x, t.y]).toEqual([0, 100, 100 - 1 - 3]);
  });

  it('along: rotated with the line, offset perpendicular to it', () => {
    const t = placeText('x', at, { x: 1, y: 1 }, 2, 'above', 'along');
    expect(t.angle).toBeCloseTo(45, 6);
    // 4px "above" a 45° line: up and to the right of the anchor point
    expect(t.x).toBeCloseTo(100 + 4 * Math.SQRT1_2, 6);
    expect(t.y).toBeCloseTo(100 - 4 * Math.SQRT1_2, 6);
    expect(placeText('x', at, { x: 1, y: 1 }, 2, 'middle', 'along')).toMatchObject({ x: 100, y: 100, baseline: 'central' });
  });

  it('along: never upside down', () => {
    expect(placeText('x', at, { x: -1, y: -1 }, 2, 'above', 'along').angle).toBeCloseTo(45, 6); // line drawn right-to-left
    expect(placeText('x', at, { x: -1, y: 1 }, 2, 'above', 'along').angle).toBeCloseTo(-45, 6);
    expect(placeText('x', at, { x: 0, y: 1 }, 2, 'above', 'along').angle).toBeCloseTo(90, 6); // vertical
  });

  it('is applied to references in the timeline', () => {
    const ws5 = makeWs({
      groups: [{ id: 'g' }],
      projects: [{ id: 'a', group: 'g' }, { id: 'b', group: 'g' }],
      milestones: [{ id: 'a.1', date: '2025-01-01' }, { id: 'b.1', date: '2025-06-01' }],
      references: [{ id: 'r', type: 'builds-on', from: 'b.1', to: 'a.1', color: null, description: '', text: 'uses', text_orientation: 'along' }],
    });
    const idx5 = indexWorkspace(ws5);
    const g = computeTimeline(idx5, layoutLanes(idx5), timeScale(day0(['2025-01-01', '2025-06-01']), TODAY, 1000), IDENTITY, TODAY);
    const e = g.edges.find((x) => x.id === 'r')!;
    const expected = (Math.atan2(e.y2 - e.y1, e.x2 - e.x1) * 180) / Math.PI;
    const upright = expected > 90 ? expected - 180 : expected < -90 ? expected + 180 : expected;
    expect(e.label!.angle).toBeCloseTo(upright, 6);
    expect(e.label!.angle).not.toBe(0);
  });
});

describe('per-line text and text size', () => {
  const ws6 = makeWs({
    groups: [{ id: 'g' }],
    projects: [{ id: 'a', group: 'g' }],
    states: [{ id: 'drafting', line: 'solid', waiting_on: 'me', text: 'state default' }],
    milestones: [
      { id: 'a.1', date: '2025-01-01', line_text: 'only this line', line_text_size: 16, line_text_position: 'below' },
      { id: 'a.2', date: '2025-06-01' },
      { id: 'a.3', date: '2025-12-01' },
    ],
  });
  const idx6 = indexWorkspace(ws6);
  const g = computeTimeline(idx6, layoutLanes(idx6), timeScale(day0(['2025-01-01', '2025-12-01']), TODAY, 1000), IDENTITY, TODAY);
  const label = (from: string) => g.segments.find((s) => s.from === from && s.to !== null)!.label!;

  it("a milestone's line text replaces the state's default on that line only", () => {
    expect(label('a.1').text).toBe('only this line');
    expect(label('a.2').text).toBe('state default');
  });

  it('uses the text size for placement below the line', () => {
    expect(label('a.1').size).toBe(16);
    expect(label('a.1').y).toBeCloseTo(g.segments[0].y + 2.5 / 2 + 16, 6);
    expect(label('a.2').size).toBe(10);
  });

  it('bigger text needs more room before it is shown', () => {
    expect(segmentText('abcdefghij', 0, 70, 0, 2, 'center', 'above', 10)).not.toBeNull(); // 56 + 8 <= 70
    expect(segmentText('abcdefghij', 0, 70, 0, 2, 'center', 'above', 16)).toBeNull(); // 89.6 + 8 > 70
  });
});

describe('closing kinds', () => {
  const ws7 = makeWs({
    groups: [{ id: 'g' }],
    projects: [{ id: 'a', group: 'g' }, { id: 'b', group: 'g' }],
    kinds: [{ id: 'draft', shape: 'open-circle' }, { id: 'closed', shape: 'filled-square', closes: true }],
    milestones: [
      { id: 'a.1', date: '2025-01-01' },
      { id: 'a.2', date: '2025-06-01', kind: 'closed', state: null },
      { id: 'b.1', date: '2025-01-01' },
      { id: 'b.2', date: '2025-06-01', kind: 'closed', state: null },
      { id: 'b.3', date: '2025-09-01', planned: true },
    ],
  });
  const idx7 = indexWorkspace(ws7);
  const g = computeTimeline(idx7, layoutLanes(idx7), timeScale(day0(['2025-01-01', '2025-09-01']), TODAY, 1000), IDENTITY, TODAY);

  it('draws the line up to a closing milestone, and nothing after it', () => {
    expect(g.segments.filter((s) => s.project === 'a').map((s) => [s.from, s.to])).toEqual([['a.1', 'a.2']]);
    expect(g.segments.filter((s) => s.project === 'b').map((s) => [s.from, s.to])).toEqual([['b.1', 'b.2']]);
  });

  it('a closed project has no state and no line to today', () => {
    expect(ws7.derived.projects.a).toMatchObject({ head: 'a.2', closed: true, current_state: null });
    expect(g.segments.some((s) => s.to === null)).toBe(false);
  });
});

describe("a single line's own look", () => {
  const ws8 = makeWs({
    groups: [{ id: 'g' }],
    projects: [{ id: 'a', group: 'g' }],
    milestones: [
      { id: 'a.1', date: '2025-01-01', line_pattern: 'dash-dot', line_color: '#123456', line_width: 6, line_opacity: 0.5 },
      { id: 'a.2', date: '2025-06-01' },
      { id: 'a.3', date: '2025-12-01' },
    ],
  });
  const idx8 = indexWorkspace(ws8);
  const g = computeTimeline(idx8, layoutLanes(idx8), timeScale(day0(['2025-01-01', '2025-12-01']), TODAY, 1000), IDENTITY, TODAY);
  const seg = (from: string) => g.segments.find((s) => s.from === from && s.to !== null)!;

  it('overrides pattern, colour, thickness and opacity of that line only', () => {
    expect([seg('a.1').line, seg('a.1').color, seg('a.1').width, seg('a.1').opacity]).toEqual(['dash-dot', '#123456', 6, 0.5]);
    expect([seg('a.2').line, seg('a.2').width, seg('a.2').opacity]).toEqual(['solid', 2.5, 1]); // the state's look
  });
});

describe('same-day milestones across projects', () => {
  // One day: main.1 → fork f (first milestone f.1) → f.2 → merged by main.2; plus an unrelated u.1.
  const wsd = makeWs({
    groups: [{ id: 'g' }],
    projects: [
      { id: 'main', group: 'g' },
      { id: 'f', group: 'g', from: 'main.1' },
      { id: 'u', group: 'g' },
    ],
    milestones: [
      { id: 'main.0', date: '2025-01-10', state: 'drafting' },
      { id: 'main.1', date: '2025-02-01', state: 'drafting' },
      { id: 'f.1', date: '2025-02-01', state: 'drafting' },
      { id: 'f.2', date: '2025-02-01', state: 'drafting' },
      { id: 'main.2', date: '2025-02-01', state: 'drafting', merges: ['f.2'] },
      { id: 'u.1', date: '2025-02-01', state: 'drafting' },
      { id: 'main.3', date: '2025-02-02', state: 'drafting' }, // the next day
    ],
  });
  const idxd = indexWorkspace(wsd);
  const rk = ranks(idxd);
  const slots = wsd.milestones.map((m) => ({ date: m.at.slice(0, 10), rank: rk.get(m.id)! }));

  it('ranks follow history within the day, across projects', () => {
    expect(['main.1', 'f.1', 'f.2', 'main.2', 'u.1', 'main.3'].map((id) => rk.get(id))).toEqual([0, 1, 2, 3, 0, 0]);
  });

  for (const [name, xs] of [
    ['time', timeScale(slots, TODAY, 1000)],
    ['event', eventScale(slots, TODAY, 1000)],
  ] as const) {
    it(`${name}: forks start right of their origin, merges land right of their source`, () => {
      const g = computeTimeline(idxd, layoutLanes(idxd), xs, IDENTITY, TODAY);
      const x = (id: string) => g.nodes.find((n) => n.id === id)!.x;
      expect(x('f.1')).toBeGreaterThan(x('main.1'));
      expect(x('f.2')).toBeGreaterThan(x('f.1'));
      expect(x('main.2')).toBeGreaterThan(x('f.2'));
      expect(x('main.3')).toBeGreaterThan(x('main.2')); // the next day stays after the crowded one
      expect(x('u.1')).toBe(x('main.1')); // unrelated: same slot
    });
  }

  it('time: steps of a day are a full NUDGE apart, and the next day does not overlap them', () => {
    const xs = timeScale(slots, TODAY, 1000);
    expect(xs.x('2025-02-01', 1, IDENTITY) - xs.x('2025-02-01', 0, IDENTITY)).toBe(NUDGE);
    expect(xs.x('2025-02-02', 0, IDENTITY) - xs.x('2025-02-01', 3, IDENTITY)).toBeGreaterThanOrEqual(NUDGE);
  });

  it('time: zoomed in far enough, every day is at its exact date again', () => {
    const near = timeScale(slots, TODAY, 1000);
    const far = { k: 400, x: -150_000 };
    const gap = near.x('2025-02-02', 0, far) - near.x('2025-02-01', 0, far);
    expect(gap).toBeGreaterThan(3 * NUDGE); // a day is wide: no pushing
  });
});

describe('hours', () => {
  // Two milestones on one day, at 09:00 and 14:00, in two unrelated projects; one planned for 16:00.
  const wsh = makeWs({
    groups: [{ id: 'g' }],
    projects: [{ id: 'a', group: 'g' }, { id: 'b', group: 'g' }],
    milestones: [
      { id: 'a.1', at: '2025-03-01T14:00' },
      { id: 'b.1', at: '2025-03-01T09:00' },
      { id: 'b.2', at: '2025-03-01T16:00', planned: true },
    ],
  });
  const idxh = indexWorkspace(wsh);
  const slots = (unit: 'day' | 'hour') => {
    const rk = ranks(idxh, unit);
    return wsh.milestones.map((m) => ({ date: unit === 'day' ? m.at.slice(0, 10) : m.at, rank: rk.get(m.id)! }));
  };

  it('in days, same-day milestones of unrelated projects share a place', () => {
    const g = computeTimeline(idxh, layoutLanes(idxh), timeScale(slots('day'), '2025-03-02', 1000), IDENTITY, '2025-03-02', 'day');
    const x = (id: string) => g.nodes.find((n) => n.id === id)!.x;
    expect(x('a.1')).toBe(x('b.1'));
  });

  it('in hours, milestones sit at their time of day', () => {
    const now = '2025-03-01T15:00';
    const xs = timeScale(slots('hour'), now, 1000);
    const g = computeTimeline(idxh, layoutLanes(idxh), xs, { k: 200, x: -150_000 }, now, 'hour');
    const x = (id: string) => g.nodes.find((n) => n.id === id)!.x;
    expect(x('b.1')).toBeLessThan(x('a.1'));
    expect(g.todayX).toBeGreaterThan(x('a.1'));
    expect(g.todayX).toBeLessThan(x('b.2'));
  });

  it('overdue follows the unit: in hours, a planned time already past is overdue', () => {
    const later = '2025-03-01T17:00';
    const gh = computeTimeline(idxh, layoutLanes(idxh), timeScale(slots('hour'), later, 1000), IDENTITY, later, 'hour');
    const gd = computeTimeline(idxh, layoutLanes(idxh), timeScale(slots('day'), '2025-03-01', 1000), IDENTITY, '2025-03-01', 'day');
    expect(gh.nodes.find((n) => n.id === 'b.2')!.overdue).toBe(true);
    expect(gd.nodes.find((n) => n.id === 'b.2')!.overdue).toBe(false); // still today
  });
});

describe('collapsed days', () => {
  // main: two steps on day 1, then a fork f with three steps on day 1 that main merges on day 2.
  const wsc = makeWs({
    groups: [{ id: 'g' }],
    projects: [{ id: 'main', group: 'g' }, { id: 'f', group: 'g', from: 'main.2' }],
    milestones: [
      { id: 'main.1', at: '2025-02-01T09:00' },
      { id: 'main.2', at: '2025-02-01T10:00', markers: ['m1'] },
      { id: 'f.1', at: '2025-02-01T11:00' },
      { id: 'f.2', at: '2025-02-01T12:00', markers: ['m1'] },
      { id: 'f.3', at: '2025-02-01T13:00' },
      { id: 'main.3', at: '2025-02-02T09:00', merges: ['f.3'] },
    ],
    markers: [{ id: 'm1', name: 'flag', icon: 'flag', color: null, description: '' }],
  });
  const idxc = indexWorkspace(wsc);
  const rk = ranks(idxc, 'day', true);
  const slots = wsc.milestones.map((m) => ({ date: m.at.slice(0, 10), rank: rk.get(m.id)! }));
  const g = computeTimeline(idxc, layoutLanes(idxc), timeScale(slots, TODAY, 1000), IDENTITY, TODAY, 'day', true);
  const nodeOf = (id: string) => g.nodes.find((n) => n.id === id || n.members?.includes(id))!;

  it('a project\'s milestones of one day become one node, drawn as the last one', () => {
    expect(g.nodes.length).toBe(3);
    expect(nodeOf('main.1').members).toEqual(['main.1', 'main.2']);
    expect(nodeOf('main.1').id).toBe('main.2');
    expect(nodeOf('f.1').members).toEqual(['f.1', 'f.2', 'f.3']);
    expect(nodeOf('main.3').members).toBeUndefined(); // alone on its day
  });

  it('collapsed days are ordered by forks: a branch comes out right of its origin\'s day', () => {
    expect([rk.get('main.1'), rk.get('main.2'), rk.get('f.1'), rk.get('f.3')]).toEqual([0, 0, 1, 1]);
    expect(nodeOf('f.1').x).toBeGreaterThan(nodeOf('main.1').x);
    expect(nodeOf('f.2').markers.map((m) => m.id)).toEqual(['m1']);
  });

  it('forks and merges attach to the collapsed nodes', () => {
    const fork = g.edges.find((e) => e.kind === 'fork')!;
    const merge = g.edges.find((e) => e.kind === 'merge')!;
    expect([fork.from, fork.to]).toEqual(['main.2', 'f.3']);
    expect([merge.from, merge.to]).toEqual(['f.3', 'main.3']);
  });

  it('without collapsing, nothing changes', () => {
    const plain = computeTimeline(idxc, layoutLanes(idxc), timeScale(slots, TODAY, 1000), IDENTITY, TODAY, 'day', false);
    expect(plain.nodes.length).toBe(6);
    expect(plain.nodes.every((n) => !n.members)).toBe(true);
  });
});

describe('stacked days', () => {
  const room = stackRoom(idx);
  const L = layoutLanes(idx, () => true, (p) => room.get(p) ?? 0);
  const rk = ranks(idx, 'day', true);
  const xs = timeScale(ws.milestones.map((m) => ({ date: m.at.slice(0, 10), rank: rk.get(m.id)! })), TODAY, 1000);
  const g = computeTimeline(idx, L, xs, IDENTITY, TODAY, 'day', false, true);
  const n = (id: string) => g.nodes.find((x) => x.id === id)!;

  it('gives lanes with a same-day stack the room for it', () => {
    expect(room.get('d')).toBe(STACK);
    expect(room.get('a')).toBe(0);
    const d = L.lanes.find((l) => l.project === 'd')!;
    expect(d.y - d.top).toBe(STACK + 17);
  });

  it("puts a day's milestones at one x, each STACK above the one before, joined by a riser", () => {
    expect(n('d.2').x).toBe(n('d.1').x);
    expect(n('d.1').y - n('d.2').y).toBe(STACK);
    expect(n('d.1').members).toBeUndefined();
    expect(g.risers).toEqual([expect.objectContaining({ from: 'd.1', to: 'd.2', x: n('d.1').x, y1: n('d.1').y - n('d.1').r, y2: n('d.2').y + n('d.2').r })]);
  });

  it('keeps the lane line on the first milestone of the day', () => {
    const d = L.lanes.find((l) => l.project === 'd')!;
    expect(n('d.1').y).toBe(d.y);
    expect(g.segments.filter((s) => s.project === 'd').every((s) => s.y === d.y)).toBe(true);
  });
});

describe('collapsed day count', () => {
  it('makes a collapsed mark large enough for its count, and no smaller than its kind', () => {
    const L = layoutLanes(idx);
    const xs = timeScale(day0(dates), TODAY, 1000);
    const g = computeTimeline(idx, L, xs, IDENTITY, TODAY, 'day', true);
    const d = g.nodes.find((n) => n.members?.length === 2)!;
    expect(d.r).toBeCloseTo(Math.max(R, countFit(d.shape, 2).r), 6);
    expect(g.nodes.find((n) => !n.members)!.countDy).toBeUndefined();
  });

  it('grows with the digits and keeps a triangle\'s number low, where it is wide', () => {
    expect(countFit('triangle', 12).r).toBeGreaterThan(countFit('triangle', 2).r);
    expect(countFit('triangle', 2).dy).toBeGreaterThan(0);
    expect(countFit('filled-diamond', 2).dy).toBe(0);
  });
});

describe('symbol size setting', () => {
  it('scales every milestone symbol on top of its kind size', () => {
    const big = structuredClone(ws);
    big.settings.kind_size = 1.5;
    const ib = indexWorkspace(big);
    const g = computeTimeline(ib, layoutLanes(ib), timeScale(day0(dates), TODAY, 1000), IDENTITY, TODAY);
    const base = computeTimeline(idx, lanes, timeScale(day0(dates), TODAY, 1000), IDENTITY, TODAY);
    expect(g.nodes.find((n) => n.id === 'a.1')!.r).toBeCloseTo(base.nodes.find((n) => n.id === 'a.1')!.r * 1.5, 6);
  });
});

describe('count size setting', () => {
  it('grows a collapsed mark to hold a larger count', () => {
    expect(countFit('triangle', 2, 2).r).toBeGreaterThan(countFit('triangle', 2).r);
    const big = structuredClone(ws);
    big.settings.count_size = 2.5;
    const ib = indexWorkspace(big);
    const xs = timeScale(day0(dates), TODAY, 1000);
    const g = computeTimeline(ib, layoutLanes(ib), xs, IDENTITY, TODAY, 'day', true);
    const d = g.nodes.find((n) => n.members?.length === 2)!;
    expect(d.r).toBeCloseTo(countFit(d.shape, 2, 2.5).r, 6);
  });
});
