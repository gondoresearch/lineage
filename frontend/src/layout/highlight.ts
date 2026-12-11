// Highlighting: transitive ancestors and descendants (over in-project order, forks,
// merges and directed references) plus undirected reference partners.
import type { Workspace } from '../api/client';

interface Graph {
  up: Map<string, Set<string>>;
  down: Map<string, Set<string>>;
  partners: Map<string, Set<string>>;
}

function emptyGraph(): Graph {
  return { up: new Map(), down: new Map(), partners: new Map() };
}

function add(m: Map<string, Set<string>>, k: string, v: string) {
  if (!m.has(k)) m.set(k, new Set());
  m.get(k)!.add(v);
}

/** Edge from ancestor `a` to descendant `b`. */
function link(g: Graph, a: string, b: string) {
  if (a === b) return;
  add(g.down, a, b);
  add(g.up, b, a);
}

function closure(g: Graph, start: string): Set<string> {
  const out = new Set([start]);
  for (const dir of [g.up, g.down]) {
    const stack = [start];
    const seen = new Set([start]);
    while (stack.length) {
      for (const n of dir.get(stack.pop()!) ?? []) {
        if (!seen.has(n)) {
          seen.add(n);
          out.add(n);
          stack.push(n);
        }
      }
    }
  }
  for (const p of g.partners.get(start) ?? []) out.add(p);
  return out;
}

function referenceLinks(ws: Workspace, g: Graph, key: (milestone: string) => string) {
  const directed = new Map(ws.reftypes.map((t) => [t.id, t.directed]));
  for (const r of ws.references) {
    const a = key(r.to);
    const b = key(r.from);
    if (directed.get(r.type)) link(g, a, b); // `from` builds on `to`
    else if (a !== b) {
      add(g.partners, a, b);
      add(g.partners, b, a);
    }
  }
}

/** Milestones related to milestone `id` (including itself). */
export function relatedMilestones(ws: Workspace, id: string): Set<string> {
  const g = emptyGraph();
  for (const [child, parents] of Object.entries(ws.derived.parents)) for (const p of parents) link(g, p, child);
  referenceLinks(ws, g, (m) => m);
  return closure(g, id);
}

/** Projects related to project `pid` (including itself), at project level. */
export function relatedProjects(ws: Workspace, pid: string): Set<string> {
  const projectOf = new Map(ws.milestones.map((m) => [m.id, m.project]));
  const g = emptyGraph();
  for (const p of ws.projects) if (p.from) link(g, projectOf.get(p.from)!, p.id);
  for (const m of ws.milestones) for (const s of m.merges ?? []) link(g, projectOf.get(s)!, m.project);
  referenceLinks(ws, g, (m) => projectOf.get(m)!);
  return closure(g, pid);
}

/** The side panel, as far as highlighting cares (see `Panel` in state.svelte.ts). */
interface PanelLike {
  kind: string;
  type: string;
  id?: string;
  ids?: string[];
}

/** Whether the panel is on an existing milestone or project (not a lane line, not a new entity). */
function panelTarget(ws: Workspace, panel: PanelLike | null): { type: 'milestones' | 'projects'; id: string } | null {
  if (!panel || panel.kind === 'line' || !panel.id) return null;
  if (panel.type === 'milestones' && ws.milestones.some((m) => m.id === panel.id)) return { type: 'milestones', id: panel.id };
  if (panel.type === 'projects' && ws.projects.some((p) => p.id === panel.id)) return { type: 'projects', id: panel.id };
  return null;
}

/**
 * Click highlighting, as milestones: while the side panel is on a milestone (viewing,
 * editing, its description or delete), the milestones related to it; on a collapsed day,
 * those related to any of its milestones; on a project, every milestone of the projects
 * related to it. Null (nothing dimmed) when the panel is closed or on anything else,
 * including a lane line.
 */
export function panelHighlight(ws: Workspace, panel: PanelLike | null): Set<string> | null {
  const t = panelTarget(ws, panel);
  if (!t) return null;
  if (t.type === 'projects') {
    const out = new Set<string>();
    for (const pid of relatedProjects(ws, t.id)) for (const m of ws.derived.projects[pid]?.milestones ?? []) out.add(m);
    return out;
  }
  if (panel!.kind === 'day' && panel!.ids) {
    const out = new Set<string>();
    for (const id of panel!.ids) for (const r of relatedMilestones(ws, id)) out.add(r);
    return out;
  }
  return relatedMilestones(ws, t.id);
}

/**
 * Click highlighting, as projects (status board, dependencies view): on a project, the
 * projects related to it; on a milestone, the projects its related milestones belong to.
 */
export function panelProjects(ws: Workspace, panel: PanelLike | null): Set<string> | null {
  const t = panelTarget(ws, panel);
  if (!t) return null;
  if (t.type === 'projects') return relatedProjects(ws, t.id);
  const projectOf = new Map(ws.milestones.map((m) => [m.id, m.project]));
  return new Set([...panelHighlight(ws, panel)!].map((m) => projectOf.get(m)!));
}
