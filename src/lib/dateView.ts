import type { TaskWithScore } from '../types';

export const DATE_TAB_ID = 'dates';

export interface DayTaskSummary {
  todo: number;
  done: number;
  total: number;
}

/** Formats a local Date into `YYYY-MM-DD`. */
export function formatLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Converts an ISO timestamp string (or YYYY-MM-DD...) into local `YYYY-MM-DD`. */
export function toLocalDateKey(iso?: string | null): string | null {
  if (!iso) return null;
  const trimmed = iso.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return formatLocalDateKey(parsed);
  }
  const prefixMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  return prefixMatch ? prefixMatch[1] : null;
}

/** Parses `YYYY-MM-DD` as local midnight Date. */
export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

/** Returns `YYYY-MM-DD` shifted by `deltaDays` days in local calendar time. */
export function shiftDateKey(key: string, deltaDays: number): string {
  const dt = parseDateKey(key);
  dt.setDate(dt.getDate() + deltaDays);
  return formatLocalDateKey(dt);
}

/**
 * Returns distinct local `YYYY-MM-DD` keys associated with a task:
 * - `deadline_at` (scheduled due date)
 * - `completed_at` (when it was finished — ensures completed tasks stay visible on that day!)
 * - `created_at` (when it was added)
 */
export function getTaskDateKeys(task: Pick<TaskWithScore, 'deadline_at' | 'completed_at' | 'created_at'>): string[] {
  const keys = new Set<string>();
  const dl = toLocalDateKey(task.deadline_at);
  const comp = toLocalDateKey(task.completed_at);
  const cr = toLocalDateKey(task.created_at);
  if (dl) keys.add(dl);
  if (comp) keys.add(comp);
  if (cr) keys.add(cr);
  return Array.from(keys);
}

/** Builds per-day task count summaries across all tasks (both pending and previously completed). */
export function buildDateSummaryMap(tasks: TaskWithScore[]): Map<string, DayTaskSummary> {
  const map = new Map<string, DayTaskSummary>();
  for (const t of tasks) {
    const isDone = t.status === 'done';
    for (const k of getTaskDateKeys(t)) {
      const prev = map.get(k);
      if (prev) {
        if (isDone) prev.done += 1;
        else prev.todo += 1;
        prev.total += 1;
      } else {
        map.set(k, {
          todo: isDone ? 0 : 1,
          done: isDone ? 1 : 0,
          total: 1,
        });
      }
    }
  }
  return map;
}

/** Filters tasks belonging to `dateKey` (`YYYY-MM-DD`), keeping both active and completed tasks. */
export function filterTasksForDate(tasks: TaskWithScore[], dateKey: string): TaskWithScore[] {
  return tasks.filter((t) => getTaskDateKeys(t).includes(dateKey));
}

/**
 * On the main "我的待办" tab, keep all active `todo` items plus tasks completed today
 * (or without a dated completion timestamp), while older completed tasks remain neatly organized
 * under their respective dates in the Date Tab (instead of being purged by snapshots).
 */
export function shouldShowInMyTodos(task: TaskWithScore, todayKey: string): boolean {
  if (task.status !== 'done') return true;
  const completedDay = toLocalDateKey(task.completed_at) ?? toLocalDateKey(task.updated_at);
  return !completedDay || completedDay === todayKey;
}

/** Formats local `YYYY-MM-DDT18:00:00±HH:MM` when creating a task inside a specific future/past date. */
export function formatDefaultDeadlineForDate(dateKey: string): string {
  const dt = parseDateKey(dateKey);
  dt.setHours(18, 0, 0, 0);
  const offsetMin = -dt.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absMin = Math.abs(offsetMin);
  const oh = String(Math.floor(absMin / 60)).padStart(2, '0');
  const om = String(absMin % 60).padStart(2, '0');
  return `${dateKey}T18:00:00${sign}${oh}:${om}`;
}

/** Builds a continuous date window covering [-60..+30] around today plus any selected or active-task extremes. */
export function buildTimelineDateKeys(
  selectedDate: string,
  summaryMap: Map<string, DayTaskSummary>,
  todayKey: string
): string[] {
  let minKey = shiftDateKey(todayKey, -45);
  let maxKey = shiftDateKey(todayKey, 30);

  if (selectedDate < minKey) minKey = shiftDateKey(selectedDate, -14);
  if (selectedDate > maxKey) maxKey = shiftDateKey(selectedDate, 14);

  for (const k of summaryMap.keys()) {
    if (k < minKey) minKey = shiftDateKey(k, -3);
    if (k > maxKey) maxKey = shiftDateKey(k, 3);
  }

  // Cap extreme outliers defensively to max 400 days so DOM stays tiny and crisp
  const out: string[] = [];
  let cur = minKey;
  for (let i = 0; i < 400 && cur <= maxKey; i += 1) {
    out.push(cur);
    cur = shiftDateKey(cur, 1);
  }
  if (!out.includes(selectedDate)) {
    out.push(selectedDate);
    out.sort();
  }
  return out;
}

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function formatDayShortLabel(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return '今天';
  if (dateKey === shiftDateKey(todayKey, -1)) return '昨天';
  if (dateKey === shiftDateKey(todayKey, 1)) return '明天';
  return WEEKDAY_LABELS[parseDateKey(dateKey).getDay()];
}
