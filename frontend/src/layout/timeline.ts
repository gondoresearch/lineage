// Timeline geometry in screen coordinates (no DOM).
import type { Milestone, Schemas, State } from '../api/client';
import { colors } from './colors';
import type { LaneLayout } from './lanes';
import { projectMilestones, type Index, keyAt, type Unit } from './model';
import type { XScale, ZoomT } from './xscale';

/** Default node radius; a kind's `size` scales it. Lines stop at a node's radius. */
export const R = 6;

export type LineStyle = Schemas['State']['line'];

export interface Node {
  id: string;
  project: string;
  x: number;
  y: number;
  /** radius: R × the kind's size; lines stop this far from the centre */
  r: number;
  shape: string;
  color: string;
  planned: boolean;
  overdue: boolean;
  /** user markers shown as badges */
  markers: { id: string; icon: string; color: string; name: string }[];
  /** a collapsed day: the ids of all its milestones (the node is drawn as the last one) */
  members?: string[];
  /** a collapsed day: where its count is written, below the centre (the node is made large
   * enough to hold it; see countFit) */
  countDy?: number;
}

/** Font size and glyph size of the count written inside a collapsed day's mark (at count size 1). */
export const COUNT_FONT = 8.5;
const DIGIT_W = 5.2;
const DIGIT_H = 3.2; // half the height of a digit

/**
 * How large a mark of `shape` must be to hold `n` written inside it at `scale` × COUNT_FONT,
 * and how far below its centre the number goes (a triangle is widest near its base).
 */
export function countFit(shape: string, n: number, scale = 1): { r: number; dy: number } {
  const tw = (String(n).length * DIGIT_W * scale) / 2;
  const h = DIGIT_H * scale;
  const base = shape.replace(/^filled-/, '');
  if (base === 'square') return { r: (Math.max(tw, h) + 1) / 0.74 + 0.5, dy: 0 };
  if (base === 'diamond') return { r: tw + h + 1.9, dy: 0 };
  if (base === 'triangle') {
    // Half-width inside the outline at height y is 0.577·(y + p) − stroke; put the digits'
    // bottom just above the base, and make p large enough for their top to fit too.
    const p = ((tw + 1.2) / 0.577 + 1.2 + 2 * h) / 1.5;
    return { r: p + 0.5, dy: p / 2 - 1.2 - h };
  }
  // circles; stars, crosses and arrows get a circle's size, the number drawn over them
  return { r: Math.hypot(tw, h) + 2.5, dy: 0 };
}

/** Optional text drawn with a line (only when its state / reference sets one). */
export interface LineText {
  text: string;
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
  /** 'central' for text sitting on the line (middle) */
  baseline: 'auto' | 'central';
  /** rotation in degrees about (x, y); 0 = horizontal */
  angle: number;
  /** font size in px */
  size: number;
}

/** Approximate width of line text at a font size. */
export const textWidth = (t: string, size = 10) => t.length * size * 0.56;

type Align = 'left' | 'center' | 'right';
type Position = 'above' | 'middle' | 'below';

/** Vertical placement relative to a line of thickness `w` at height `y`. */
function textY(y: number, w: number, pos: Position, size: number): { y: number; baseline: 'auto' | 'central' } {
  return { y: y + textOffset(w, pos, size), baseline: pos === 'middle' ? 'central' : 'auto' };
}

/** Distance of the text baseline from the line, perpendicular to it (negative = above). */
function textOffset(w: number, pos: Position, size: number): number {
  return pos === 'middle' ? 0 : pos === 'above' ? -(w / 2 + 3) : w / 2 + size;
}

/**
 * Text at point `at` of a line whose direction there is `tangent`. Horizontal:
 * always level. Along: rotated to follow the line, flipped so it never reads
 * upside down; above / below are then relative to the line itself.
 */
export function placeText(
  text: string,
  at: { x: number; y: number },
  tangent: { x: number; y: number },
  w: number,
  pos: Position,
  orientation: 'horizontal' | 'along',
  size = 10,
): LineText {
  let angle = 0;
  if (orientation === 'along' && (tangent.x || tangent.y)) {
    angle = (Math.atan2(tangent.y, tangent.x) * 180) / Math.PI;
    if (angle > 90) angle -= 180;
    if (angle < -90) angle += 180;
  }
  const off = textOffset(w, pos, size);
  const rad = (angle * Math.PI) / 180;
  // The offset (0, off) in the text's rotated frame.
  return {
    text,
    x: at.x - off * Math.sin(rad),
    y: at.y + off * Math.cos(rad),
    anchor: 'middle',
    baseline: pos === 'middle' ? 'central' : 'auto',
    angle,
    size,
  };
}

/** Text on a horizontal lane segment; null if it does not fit. */
export function segmentText(
  text: string,
  x1: number,
  x2: number,
  y: number,
  w: number,
  align: Align,
  pos: Position,
  size = 10,
): LineText | null {
  if (!text || textWidth(text, size) + 8 > x2 - x1) return null;
  const x = align === 'left' ? x1 + 4 : align === 'right' ? x2 - 4 : (x1 + x2) / 2;
  const anchor = align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle';
  return { text, x, anchor, ...textY(y, w, pos, size), angle: 0, size };
}

/** Derivative at fraction t of a cubic Bézier (the tangent direction). */
function bezierSlope(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;
  return 3 * u * u * (p1 - p0) + 6 * u * t * (p2 - p1) + 3 * t * t * (p3 - p2);
}

/** Point at fraction t along a cubic Bézier. */
function bezier(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

export interface Segment {
  project: string;
  /** milestone whose state styles the segment */
  from: string;
  /** milestone it leads to; null for the line from the head to today */
  to: string | null;
  x1: number;
  x2: number;
  y: number;
  line: LineStyle;
  color: string;
  /** the state's line opacity (planned parts are faded on top of this) */
  opacity: number;
  /** line thickness */
  width: number;
  faded: boolean;
  label: LineText | null;
}

export interface Edge {
  kind: 'fork' | 'merge' | 'reference';
  /** project id (fork), merging milestone id (merge) or reference id */
  id: string;
  from: string;
  to: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  path: string;
  color: string;
  line: LineStyle;
  /** the reference type's line opacity; 1 for forks and merges */
  opacity: number;
  /** line thickness */
  width: number;
  arrow: boolean;
  /** the reference's own text, if set */
  label: LineText | null;
}

/** In stacked days: the short vertical line joining two stacked milestones of one day. */
export interface Riser {
  project: string;
  /** the lower milestone, whose state styles the riser */
  from: string;
  /** the upper one */
  to: string;
  x: number;
  /** from the lower node's top up to the upper node's bottom (y1 > y2) */
  y1: number;
  y2: number;
  color: string;
}

export interface TimelineGeometry {
  nodes: Node[];
  risers: Riser[];
  segments: Segment[];
  edges: Edge[];
  todayX: number;
}

/**
 * Rank of each milestone among the milestones of its day (or, in hours, of its exact time),
 * across all projects: its depth along history links (previous milestone in the project,
 * fork origin, merge sources) that stay within the same day. A same-day fork therefore sits right of its origin, and
 * a same-day merge right of what it merges; unrelated same-day milestones share a rank.
 */
export function ranks(idx: Index, unit: Unit = 'day', collapse = false): Map<string, number> {
  // With `collapse`, a project's milestones of one day count as one (they share a rank).
  const group = (m: Milestone) => (collapse ? `${m.project}|${keyAt(m.at, unit)}` : m.id);
  const groupOf = new Map(idx.ws.milestones.map((m) => [m.id, group(m)]));
  const parents = new Map<string, Set<string>>();
  for (const p of idx.ws.projects) {
    const ms = projectMilestones(idx, p.id);
    ms.forEach((m, i) => {
      const g = group(m);
      const ps = parents.get(g) ?? new Set<string>();
      // Collapsed, a branch forked and merged back on one day would make a loop between the two
      // days; order by forks only then, so branches come out to the right of their origin's day.
      for (const id of [...(i > 0 ? [ms[i - 1].id] : p.from ? [p.from] : []), ...(collapse ? [] : (m.merges ?? []))]) {
        const pg = groupOf.get(id);
        if (pg !== undefined && pg !== g) ps.add(pg);
      }
      parents.set(g, ps);
    });
  }
  const dayOfGroup = new Map(idx.ws.milestones.map((m) => [group(m), keyAt(m.at, unit)]));
  const out = new Map<string, number>();
  const visiting = new Set<string>();
  const rank = (g: string): number => {
    const known = out.get(g);
    if (known !== undefined) return known;
    if (visiting.has(g)) return 0; // the backend rejects cycles; just never loop
    visiting.add(g);
    let r = 0;
    for (const p of parents.get(g) ?? []) if (dayOfGroup.get(p) === dayOfGroup.get(g)) r = Math.max(r, rank(p) + 1);
    visiting.delete(g);
    out.set(g, r);
    return r;
  };
  return new Map(idx.ws.milestones.map((m) => [m.id, rank(group(m))]));
}

/** Least vertical distance between stacked milestones of one day (centre to centre). */
export const STACK = 26;

/** The radius of the largest milestone symbol on the timeline (kind size × the workspace's
 * symbol size; with `collapse`, at least a mark with a two-digit count). */
export function largestR(idx: Index, collapse = false): number {
  const sizes = idx.ws.kinds.map((k) => k.size ?? 1);
  const r = R * Math.max(1, ...sizes) * (idx.ws.settings.kind_size ?? 1);
  return collapse ? Math.max(r, countFit('triangle', 99, idx.ws.settings.count_size ?? 1).r) : r;
}

/** Vertical distance between stacked milestones: the largest symbol plus 12px of clear space
 * (room for the line joining them), and never less than STACK. */
export const stackStep = (idx: Index) => Math.max(STACK, 2 * largestR(idx) + 12);

/** Room each project needs above its lane line for its highest stack of same-day milestones. */
export function stackRoom(idx: Index, unit: Unit = 'day'): Map<string, number> {
  const step = stackStep(idx);
  const out = new Map<string, number>();
  for (const p of idx.ws.projects) {
    const longest = Math.max(1, ...dayRuns(projectMilestones(idx, p.id), unit, true).map((r) => r.length));
    out.set(p.id, (longest - 1) * step);
  }
  return out;
}

/** A project's milestones in order, as runs of the same day (or single milestones). */
function dayRuns(ms: Milestone[], unit: Unit, collapse: boolean): Milestone[][] {
  const out: Milestone[][] = [];
  for (const m of ms) {
    const last = out[out.length - 1];
    if (collapse && last && keyAt(last[0].at, unit) === keyAt(m.at, unit)) last.push(m);
    else out.push([m]);
  }
  return out;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Curve leaving (x1,y1) vertically and entering (x2,y2) horizontally. */
function elbow(x1: number, y1: number, x2: number, y2: number): string {
  return `M${r2(x1)},${r2(y1)} C${r2(x1)},${r2(y2)} ${r2(x1)},${r2(y2)} ${r2(x2)},${r2(y2)}`;
}

/** Endpoints for a fork/merge edge between two nodes in different lanes. */
function elbowEnds(a: Node, b: Node) {
  const dir = b.y > a.y ? 1 : -1;
  const x1 = a.x;
  const y1 = a.y + dir * a.r;
  if (b.x - b.r > a.x + 1) return { x1, y1, x2: b.x - b.r, y2: b.y };
  // Target not to the right of the source: enter from above/below instead.
  return { x1, y1, x2: b.x, y2: b.y - dir * b.r };
}

export function computeTimeline(
  idx: Index,
  lanes: LaneLayout,
  xs: XScale,
  t: ZoomT,
  today: string,
  unit: Unit = 'day',
  /** draw each project's milestones of one day as a single mark ("×n") */
  collapse = false,
  /** draw each project's milestones of one day one above the other, at the day's place */
  stack = false,
): TimelineGeometry {
  const c = colors(idx);
  // Stacked, a project's day takes one place on the axis, as when collapsed.
  const rank = ranks(idx, unit, collapse || stack);
  /** a milestone's place at the unit; `today` is given at the same unit */
  const at = (m: Milestone) => keyAt(m.at, unit);
  const todayX = xs.today(t);
  /** the workspace's scale for every milestone symbol */
  const kindSize = idx.ws.settings.kind_size ?? 1;
  const step = stackStep(idx);
  const nodes: Node[] = [];
  const nodeById = new Map<string, Node>();
  const segments: Segment[] = [];
  const risers: Riser[] = [];
  const edges: Edge[] = [];
  const stateOf = (m: Milestone) => (m.state ? idx.states.get(m.state) : undefined);
  // A lane line's look: the milestone's own settings for the line after it, else its state's.
  const lineOf = (m: Milestone): LineStyle => m.line_pattern ?? stateOf(m)?.line ?? 'solid';

  for (const lane of lanes.lanes) {
    const runs = dayRuns(projectMilestones(idx, lane.project), unit, collapse || stack);
    // One node per run on the lane, drawn as its last milestone (whose state the line after it shows).
    const ms = runs.map((run) => run[run.length - 1]);
    const node = (m: Milestone, run: Milestone[], y: number): Node => {
      const markerIds = [...new Set(run.flatMap((x) => x.markers ?? []))];
      const n: Node = {
        id: m.id,
        project: m.project,
        x: xs.x(at(m), rank.get(m.id) ?? 0, t),
        y,
        r: R * (idx.kinds.get(m.kind)?.size ?? 1) * kindSize,
        shape: idx.kinds.get(m.kind)?.shape ?? 'open-circle',
        color: c.milestone(m),
        planned: run.every((x) => !!x.planned),
        overdue: run.some((x) => !!x.planned && at(x) < today),
        markers: markerIds.flatMap((id) => {
          const mk = idx.markers.get(id);
          return mk ? [{ id, icon: mk.icon, color: c.marker(mk), name: mk.name }] : [];
        }),
        ...(run.length > 1 ? { members: run.map((x) => x.id) } : {}),
      };
      if (run.length > 1) {
        // Big enough to hold the count; never smaller than the kind's own size.
        const fit = countFit(n.shape, run.length, idx.ws.settings.count_size ?? 1);
        n.countDy = fit.dy * Math.max(1, n.r / fit.r);
        n.r = Math.max(n.r, fit.r);
      }
      nodes.push(n);
      for (const x of run) nodeById.set(x.id, n);
      return n;
    };
    const laneNodes = runs.map((run) => {
      if (!stack) return node(run[run.length - 1], run, lane.y);
      // Stacked: the day's first milestone on the lane line, each later one a step above the one before.
      const own = run.map((m, k) => node(m, [m], lane.y - k * step));
      for (let k = 1; k < own.length; k++) {
        const [lo, hi] = [own[k - 1], own[k]];
        const y1 = lo.y - lo.r;
        const y2 = hi.y + hi.r;
        if (y1 - y2 > 0.5) risers.push({ project: lane.project, from: lo.id, to: hi.id, x: lo.x, y1, y2, color: c.segment(run[k - 1]) });
      }
      return own[0];
    });

    // The milestone's own line text, else its state's default text.
    const lineText = (m: Milestone, st: State | undefined, x1: number, x2: number, y: number): LineText | null => {
      const w = m.line_width ?? st?.line_width ?? 2.5;
      if (m.line_text) {
        return segmentText(m.line_text, x1, x2, y, w, m.line_text_align ?? 'center', m.line_text_position ?? 'above', m.line_text_size ?? 10);
      }
      if (st?.text) return segmentText(st.text, x1, x2, y, w, st.text_align ?? 'center', st.text_position ?? 'above', st.text_size ?? 10);
      return null;
    };

    const seg = (from: Milestone, to: Milestone | null, x1: number, x2: number, faded: boolean) => {
      if (x2 - x1 > 0.5) {
        const st = stateOf(from);
        segments.push({
          project: lane.project,
          from: from.id,
          to: to?.id ?? null,
          x1,
          x2,
          y: lane.y,
          line: lineOf(from),
          color: c.segment(from),
          opacity: from.line_opacity ?? st?.opacity ?? 1,
          width: from.line_width ?? st?.line_width ?? 2.5,
          faded,
          label: lineText(from, st, x1, x2, lane.y),
        });
      }
    };

    const d = idx.ws.derived.projects[lane.project];
    const headIdx = d?.head ? runs.findIndex((run) => run.some((m) => m.id === d.head)) : -1;
    const head = headIdx >= 0 ? ms[headIdx] : undefined;
    // Head → today, in the head's state style, if someone is expected to act.
    const toToday = !!head && !d.merged && !d.closed && at(head) < today && stateOf(head)?.waiting_on !== 'nobody';
    const closes = (m: Milestone) => !!idx.kinds.get(m.kind)?.closes;

    for (let i = 0; i + 1 < ms.length; i++) {
      const a = ms[i];
      const b = ms[i + 1];
      // Covered by the head → today line below.
      if (toToday && i >= headIdx && at(b) < today) continue;
      // A closing milestone ends the lane: no line after it.
      if (closes(a)) continue;
      let x1 = laneNodes[i].x + laneNodes[i].r;
      // Before a future planned milestone, the faded part starts at today.
      if (b.planned && at(b) > today && !(a.planned && at(a) > today)) x1 = Math.max(x1, todayX);
      seg(a, b, x1, laneNodes[i + 1].x - laneNodes[i + 1].r, !!(a.planned || b.planned));
    }

    if (toToday) {
      // Broken around overdue planned milestones so the line stops at their edges.
      let x1 = laneNodes[headIdx].x + laneNodes[headIdx].r;
      for (let i = headIdx + 1; i < ms.length && at(ms[i]) < today; i++) {
        seg(head!, null, x1, laneNodes[i].x - laneNodes[i].r, false);
        x1 = laneNodes[i].x + laneNodes[i].r;
      }
      seg(head!, null, x1, todayX, false);
    }
  }

  // Forks: origin milestone → project's first milestone.
  for (const p of idx.ws.projects) {
    if (!p.from) continue;
    const firstId = idx.ws.derived.projects[p.id]?.milestones[0];
    const a = nodeById.get(p.from);
    const b = firstId ? nodeById.get(firstId) : undefined;
    if (!a || !b) continue;
    const e = elbowEnds(a, b);
    edges.push({ kind: 'fork', id: p.id, from: a.id, to: b.id, ...e, path: elbow(e.x1, e.y1, e.x2, e.y2), color: c.fork(p), line: 'solid', opacity: 1, width: idx.ws.settings.fork_width ?? 1.8, arrow: false, label: null });
  }

  // Merges: source milestone → merging milestone.
  for (const m of idx.ws.milestones) {
    for (const src of m.merges ?? []) {
      const a = nodeById.get(src);
      const b = nodeById.get(m.id);
      if (!a || !b) continue;
      const e = elbowEnds(a, b);
      edges.push({ kind: 'merge', id: m.id, from: a.id, to: b.id, ...e, path: elbow(e.x1, e.y1, e.x2, e.y2), color: c.merge(idx.milestones.get(src)!), line: 'solid', opacity: 1, width: idx.ws.settings.merge_width ?? 1.8, arrow: false, label: null });
    }
  }

  // References: from → to; the arrowhead (if directed) points at `to`.
  for (const r of idx.ws.references) {
    const a = nodeById.get(r.from);
    const b = nodeById.get(r.to);
    const rt = idx.reftypes.get(r.type);
    if (!a || !b || !rt || a === b) continue; // both ends inside one collapsed day
    let x1: number, y1: number, x2: number, y2: number, path: string;
    // Where along the line the text goes: near `from`, the middle, or near `to`.
    const t = r.text_align === 'left' ? 0.15 : r.text_align === 'right' ? 0.85 : 0.5;
    let at: { x: number; y: number };
    let tangent: { x: number; y: number };
    if (Math.abs(a.y - b.y) < 0.5) {
      // Same lane: arc above it, leaving and entering through the node tops.
      [x1, y1, x2, y2] = [a.x, a.y - a.r, b.x, b.y - b.r];
      const lift = Math.min(28, 10 + Math.abs(b.x - a.x) / 6);
      path = `M${r2(x1)},${r2(y1)} C${r2(x1)},${r2(y1 - lift)} ${r2(x2)},${r2(y2 - lift)} ${r2(x2)},${r2(y2)}`;
      at = { x: bezier(x1, x1, x2, x2, t), y: bezier(y1, y1 - lift, y2 - lift, y2, t) };
      tangent = { x: bezierSlope(x1, x1, x2, x2, t), y: bezierSlope(y1, y1 - lift, y2 - lift, y2, t) };
    } else {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      [x1, y1, x2, y2] = [a.x + (dx / len) * a.r, a.y + (dy / len) * a.r, b.x - (dx / len) * b.r, b.y - (dy / len) * b.r];
      path = `M${r2(x1)},${r2(y1)} L${r2(x2)},${r2(y2)}`;
      at = { x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t };
      tangent = { x: x2 - x1, y: y2 - y1 };
    }
    const width = rt.line_width ?? 1.4;
    const label: LineText | null = r.text
      ? placeText(r.text, at, tangent, width, r.text_position ?? 'above', r.text_orientation ?? 'horizontal', r.text_size ?? 10)
      : null;
    edges.push({ kind: 'reference', id: r.id, from: a.id, to: b.id, x1, y1, x2, y2, path, color: c.reference(r), line: rt.line, opacity: rt.opacity ?? 1, width, arrow: rt.directed, label });
  }

  return { nodes, risers, segments, edges, todayX };
}
