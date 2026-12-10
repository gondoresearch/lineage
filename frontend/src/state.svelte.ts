// Shared UI state (Svelte runes). Survives view switches.
import { api, ApiError, auth, fetchMe, fetchWorkspace, messagesOf, resetEtag, type EntityType, type Workspace } from './api/client';
import type { Filters } from './layout/filters';
import { noHidden, type Hidden, type LegendKey } from './layout/legend';
import type { Unit } from './layout/model';
import type { Mode, ZoomT } from './layout/xscale';
import { findEntity } from './lib/entities';

export const VIEWS = ['timeline', 'status', 'deps', 'settings'] as const;
export type View = (typeof VIEWS)[number];

/** What the side panel shows. */
export type Panel =
  | { kind: 'view'; type: EntityType; id: string }
  /** one lane line: the line after milestone `id` */
  | { kind: 'line'; type: 'milestones'; id: string }
  | { kind: 'form'; type: EntityType; id?: string; preset?: Record<string, unknown>; title?: string }
  | { kind: 'description'; type: EntityType; id: string }
  | { kind: 'delete'; type: EntityType; id: string }
  /** a collapsed day of one project: its milestones, in order (`id` is the last one) */
  | { kind: 'day'; type: 'milestones'; id: string; ids: string[] };

/** A form waiting for the user to click a milestone on the timeline. */
export interface Picking {
  prompt: string;
  /** milestone that cannot be picked (e.g. the reference's own source) */
  exclude?: string;
  onPick: (milestoneId: string) => void;
}

export interface Toast {
  seq: number;
  message: string;
  undo: boolean;
}

export const app = $state({
  /** logged-in user name; null: not logged in; undefined: not checked yet */
  user: undefined as string | null | undefined,
  /** whether the logged-in user is an admin (can manage the other accounts) */
  admin: false,
  /** the user must choose a new password before anything else (the default admin) */
  mustChange: false,
  ws: null as Workspace | null,
  /** running lineage version, from the backend */
  version: null as string | null,
  error: null as string | null,
  view: 'timeline' as View,
  timeline: { mode: 'time' as Mode, unit: 'day' as Unit, collapse: false, stack: false, spread: false, zoom: { k: 1, x: 0 } as ZoomT },
  panel: null as Panel | null,
  toast: null as Toast | null,
  picking: null as Picking | null,
  /** shared by the timeline, status board and dependencies view */
  filters: { groups: [], states: [], hideInactive: false } as Filters,
  /** what the pointer is over, for hover highlighting */
  hover: null as { type: 'milestones' | 'projects'; id: string } | null,
  /** legend entries hidden from the timeline (marks of that type) */
  hidden: noHidden() as Hidden,
  /** legend entry under the pointer: dims the marks of other types */
  legendHover: null as LegendKey | null,
});

// ------------------------------------------------------------------ theme

export type Theme = 'auto' | 'light' | 'dark';
const THEME_KEY = 'lineage-theme';

/** The saved theme choice ('auto' follows the system). Storage may be unavailable. */
export function savedTheme(): Theme {
  try {
    const t = localStorage.getItem(THEME_KEY);
    return t === 'light' || t === 'dark' ? t : 'auto';
  } catch {
    return 'auto';
  }
}

export function applyTheme(t: Theme): void {
  if (t === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  try {
    if (t === 'auto') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, t);
  } catch {
    // private mode etc.: the choice just isn't remembered
  }
}

/** Re-fetch every 5 s (If-None-Match, so unchanged data costs a 304) to pick up hand edits. */
export function startPolling(intervalMs = 5000): () => void {
  const timer = setInterval(() => {
    if (document.visibilityState === 'visible' && app.user && !app.mustChange) load();
  }, intervalMs);
  return () => clearInterval(timer);
}

/** Ask the user to click a milestone on the timeline (switches to the timeline if needed). */
export function startPicking(p: Picking): void {
  app.picking = p;
  if (app.view !== 'timeline') location.hash = '#/timeline';
}

export function stopPicking(): void {
  app.picking = null;
}

export async function load(): Promise<void> {
  try {
    const ws = await fetchWorkspace();
    if (ws) {
      app.ws = ws;
      // Close the panel if what it shows no longer exists (e.g. after undo).
      const p = app.panel;
      if (p && 'id' in p && p.id && !findEntity(ws, p.type, p.id)) app.panel = null;
    }
    app.error = null;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      loggedOut();
      return;
    }
    if (e instanceof ApiError && e.status === 403 && (e.body as { must_change?: boolean } | null)?.must_change) {
      app.mustChange = true;
      return;
    }
    app.error = e instanceof ApiError ? e.message : `Cannot reach the server (${e})`;
  }
}

// ------------------------------------------------------------------ timeline view

/** The timeline's toolbar choices, remembered per user in this browser. */
const VIEW_KEY = (user: string) => `lineage-timeline:${user}`;

/** Put back the toolbar choices this user last made here (unknown values are ignored). */
export function restoreView(user: string | null | undefined): void {
  if (!user) return;
  let v: Record<string, unknown> = {};
  try {
    v = JSON.parse(localStorage.getItem(VIEW_KEY(user)) ?? '{}') ?? {};
  } catch {
    return; // storage unavailable or garbled: keep the defaults
  }
  // Start from the defaults, so one user's choices never carry over to the next.
  const t = app.timeline;
  Object.assign(t, { mode: 'time', unit: 'day', collapse: false, stack: false, spread: false });
  if (v.mode === 'time' || v.mode === 'linear' || v.mode === 'event') t.mode = v.mode;
  if (v.unit === 'day' || v.unit === 'hour') t.unit = v.unit;
  for (const k of ['collapse', 'stack', 'spread'] as const) if (typeof v[k] === 'boolean') t[k] = v[k];
}

/** Remember the toolbar choices (call from an effect, so it follows every change). */
export function saveView(): void {
  if (!app.user) return;
  const { mode, unit, collapse, stack, spread } = app.timeline;
  try {
    localStorage.setItem(VIEW_KEY(app.user), JSON.stringify({ mode, unit, collapse, stack, spread }));
  } catch {
    // private mode etc.: the choices just aren't remembered
  }
}

// ------------------------------------------------------------------ session

/** Clear everything that belongs to the previous user. */
function loggedOut(): void {
  app.user = null;
  app.admin = false;
  app.mustChange = false;
  app.ws = null;
  app.panel = null;
  app.picking = null;
  app.toast = null;
  app.error = null;
  resetEtag();
}

/** Find out who is logged in (on start), then load their workspace. */
export async function checkSession(): Promise<void> {
  try {
    const me = await fetchMe();
    app.user = me?.username ?? null;
    restoreView(app.user);
    app.admin = me?.admin ?? false;
    app.mustChange = me?.must_change ?? false;
    if (app.user && !app.mustChange) await load();
  } catch (e) {
    app.user = null;
    app.error = `Cannot reach the server (${e})`;
  }
}

/** Throws ApiError on failure (401 wrong credentials, 429 locked out). */
export async function logIn(username: string, password: string): Promise<void> {
  const me = await auth.login(username, password);
  resetEtag();
  app.user = me.username;
  restoreView(app.user);
  app.admin = me.admin ?? false;
  app.mustChange = me.must_change ?? false;
  app.error = null;
  if (!app.mustChange) await load();
}

export async function logOut(): Promise<void> {
  try {
    await auth.logout();
  } finally {
    loggedOut();
  }
}

export function routeFromHash(): void {
  const v = location.hash.replace(/^#\/?/, '') as View;
  app.view = VIEWS.includes(v) ? v : 'timeline';
}

// ------------------------------------------------------------------ panel

/** Show the milestones of a collapsed day. */
export function selectDay(ids: string[]): void {
  app.panel = { kind: 'day', type: 'milestones', id: ids[ids.length - 1], ids };
}

export function select(type: EntityType, id: string): void {
  app.panel = { kind: 'view', type, id };
}

/** Open one lane line (the line after a milestone) for editing. */
export function selectLine(milestoneId: string): void {
  app.panel = { kind: 'line', type: 'milestones', id: milestoneId };
}

export function openForm(type: EntityType, opts: { id?: string; preset?: Record<string, unknown>; title?: string } = {}): void {
  app.panel = { kind: 'form', type, ...opts };
}

export function closePanel(): void {
  app.panel = null;
}

/**
 * Whether a lane line (the line after milestone `from`, in state `stateId`) is
 * the one being worked on: the line opened for editing, or every line of a state
 * opened from Settings.
 */
export function isSelectedLine(stateId: string, from: string): boolean {
  const p = app.panel;
  if (!p) return false;
  if (p.kind === 'line') return p.id === from;
  return p.kind === 'view' && p.type === 'states' && p.id === stateId;
}

/**
 * Whether the side panel is working on this entity: viewing it, editing it, its
 * description or its deletion. For milestones also the source of a fork, merge or
 * reference being created, and the milestone whose state line was clicked.
 */
export function isSelected(type: EntityType, id: string): boolean {
  const p = app.panel;
  if (!p) return false;
  if (p.type === type && 'id' in p && p.id === id) return true;
  if (type !== 'milestones') return false;
  if (p.kind === 'form' && !p.id) {
    const pre = (p.preset ?? {}) as { from?: string; merges?: string[] };
    return pre.from === id || (pre.merges ?? []).includes(id);
  }
  return false;
}

// ------------------------------------------------------------------ changes

let toastSeq = 0;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function showToast(message: string, undo = true): void {
  app.toast = { seq: ++toastSeq, message, undo };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { app.toast = null; }, 7000);
}

/** Run a write, reload the workspace and show a toast. Errors propagate to the caller (forms show them). */
export async function change<T>(fn: () => Promise<T>, message: string): Promise<T> {
  const result = await fn();
  await load();
  showToast(message);
  return result;
}

export async function undoLast(): Promise<void> {
  try {
    await api.undo();
    await load();
    showToast('Undone.');
  } catch (e) {
    showToast(messagesOf(e).join(' '), false);
  }
}
