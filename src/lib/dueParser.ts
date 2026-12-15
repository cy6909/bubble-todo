import type { Priority, Urgency } from '../types';
import { formatDisplayDateTime, formatLocalIso } from './time';

export interface ParsedQuickInput {
  cleanTitle: string;
  tags: string[];
  assignee: string | null;
  priority: Priority | null;
  urgency: Urgency | null;
  deadlineAt: string | null;
  deadlineDisplay: string | null;
  /** True when user typed a bare today time like `due:09:00` that has already passed today. */
  isPastTodayTime: boolean;
  /** Suggested ISO string shifted to tomorrow at the same HH:MM:SS. */
  tomorrowShiftIso: string | null;
  tomorrowShiftDisplay: string | null;
  /** True when `due-` trigger token is currently present in the input. */
  hasDuePickerTrigger: boolean;
}

function makeTodayDate(now: Date, h: number, m: number, s: number): Date | null {
  if (h < 0 || h > 23 || m < 0 || m > 59 || s < 0 || s > 59) return null;
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, s, 0);
  return d;
}

/**
 * Parse inline quick-capture syntax:
 * - `#标签`
 * - `&负责人` (or `owner:负责人` / `负责人:负责人`) -> defaults to "自己" when omitted
 * - `!P0` ~ `!P3`
 * - `@高` / `@中` / `@低` (also `@high` / `@medium` / `@low`)
 * - `due:18:00`, `due 18:00`, `due:1830`, `due:18:30:00` -> binds to TODAY
 * - `due:+30m`, `due:+2h`, `due:+1d` -> relative offset from now
 * - `due:明天10:00`, `due:后天09:30`, `due:今天18:00`
 * - `due:2026-12-10 18:30:00`, `due:2026-12-10T18:30:00`, `due:2026-12-10`
 * - `due-` -> triggers interactive Y/M/D + HH:MM:SS calendar picker
 */
export function parseQuickInput(
  raw: string,
  now: Date = new Date(),
  pickedDeadlineIso: string | null = null
): ParsedQuickInput {
  let working = raw;
  const tags: string[] = [];
  let assignee: string | null = null;
  let priority: Priority | null = null;
  let urgency: Urgency | null = null;
  let deadlineDate: Date | null = null;
  let isBareTodayTime = false;

  // Detect `due-` trigger (not followed by digits)
  const hasDuePickerTrigger = /(?:^|\s)due-(?=$|\s)/i.test(working);
  if (hasDuePickerTrigger) {
    working = working.replace(/(?:^|\s)due-(?=$|\s)/gi, ' ');
  }

  // 1. Full date-time: due:2026-12-10 18:30:00 | due:2026-12-10T18:30 | due:2026-12-10
  const fullDateRe =
    /(?:^|\s)due[:\s]+(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?(?=\s|$)/i;
  const fullMatch = working.match(fullDateRe);
  if (fullMatch) {
    const y = Number(fullMatch[1]);
    const mo = Number(fullMatch[2]);
    const d = Number(fullMatch[3]);
    const h = fullMatch[4] !== undefined ? Number(fullMatch[4]) : 23;
    const mi = fullMatch[5] !== undefined ? Number(fullMatch[5]) : 59;
    const s = fullMatch[6] !== undefined ? Number(fullMatch[6]) : 0;
    const candidate = new Date(y, mo - 1, d, h, mi, s, 0);
    if (!Number.isNaN(candidate.getTime())) {
      deadlineDate = candidate;
      working = working.replace(fullMatch[0], ' ');
    }
  }

  // 2. Named day + optional time: due:明天10:00 / due:后天 09:30:00 / due:今天18:00 / due:tomorrow 10:00
  if (!deadlineDate) {
    const namedDayRe =
      /(?:^|\s)due[:\s]*(今天|明天|后天|today|tomorrow)(?:\s*(\d{1,2}):(\d{2})(?::(\d{2}))?)?(?=\s|$)/i;
    const m = working.match(namedDayRe);
    if (m) {
      const kw = m[1].toLowerCase();
      const offsetDays = kw === '明天' || kw === 'tomorrow' ? 1 : kw === '后天' ? 2 : 0;
      const h = m[2] !== undefined ? Number(m[2]) : 18;
      const mi = m[3] !== undefined ? Number(m[3]) : 0;
      const s = m[4] !== undefined ? Number(m[4]) : 0;
      const candidate = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + offsetDays,
        h,
        mi,
        s,
        0
      );
      if (!Number.isNaN(candidate.getTime())) {
        deadlineDate = candidate;
        if (offsetDays === 0) isBareTodayTime = true;
        working = working.replace(m[0], ' ');
      }
    }
  }

  // 3. Relative offset: due:+30m, due:+2h, due:+1d
  if (!deadlineDate) {
    const relRe = /(?:^|\s)due[:\s]*\+(\d+(?:\.\d+)?)\s*(m|min|mins|h|hr|hrs|d|day|days)(?=\s|$)/i;
    const m = working.match(relRe);
    if (m) {
      const val = Number(m[1]);
      const unit = m[2].toLowerCase();
      const ms =
        unit.startsWith('d')
          ? val * 86400_000
          : unit.startsWith('h')
          ? val * 3600_000
          : val * 60_000;
      deadlineDate = new Date(now.getTime() + ms);
      working = working.replace(m[0], ' ');
    }
  }

  // 4. Bare time today: due:18:00 | due 18:00 | due:18:30:00 | due:1830
  if (!deadlineDate) {
    const bareColonRe = /(?:^|\s)due[:\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?=\s|$)/i;
    const mColon = working.match(bareColonRe);
    if (mColon) {
      const candidate = makeTodayDate(
        now,
        Number(mColon[1]),
        Number(mColon[2]),
        mColon[3] !== undefined ? Number(mColon[3]) : 0
      );
      if (candidate) {
        deadlineDate = candidate;
        isBareTodayTime = true;
        working = working.replace(mColon[0], ' ');
      }
    } else {
      const bareCompactRe = /(?:^|\s)due[:\s]+(\d{2})(\d{2})(?=\s|$)/i;
      const mCompact = working.match(bareCompactRe);
      if (mCompact) {
        const candidate = makeTodayDate(now, Number(mCompact[1]), Number(mCompact[2]), 0);
        if (candidate) {
          deadlineDate = candidate;
          isBareTodayTime = true;
          working = working.replace(mCompact[0], ' ');
        }
      }
    }
  }

  // If calendar picker already selected a structured deadline, it takes precedence unless user typed explicit new due:
  if (!deadlineDate && pickedDeadlineIso) {
    const picked = new Date(pickedDeadlineIso);
    if (!Number.isNaN(picked.getTime())) {
      deadlineDate = picked;
    }
  }

  // 5. Priority: !P0 ~ !P3
  const prioRe = /(?:^|\s)!(P[0-3])(?=\s|$)/gi;
  let prioMatch: RegExpExecArray | null;
  while ((prioMatch = prioRe.exec(working)) !== null) {
    priority = prioMatch[1].toUpperCase() as Priority;
  }
  working = working.replace(prioRe, ' ');

  // 6. Urgency: @高 / @中 / @低 / @high / @medium / @low
  const urgRe = /(?:^|\s)@(高|中|低|紧急|急|high|medium|med|low)(?=\s|$)/gi;
  let urgMatch: RegExpExecArray | null;
  while ((urgMatch = urgRe.exec(working)) !== null) {
    const token = urgMatch[1].toLowerCase();
    if (token === '高' || token === '紧急' || token === '急' || token === 'high') {
      urgency = 'high';
    } else if (token === '低' || token === 'low') {
      urgency = 'low';
    } else {
      urgency = 'medium';
    }
  }
  working = working.replace(urgRe, ' ');

  // 7. Tags: #工作 #研发排障 #bug-1
  const tagRe = /(?:^|\s)#([^\s#@!&]+)(?=\s|$)/g;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagRe.exec(working)) !== null) {
    const cleanTag = tagMatch[1].trim();
    if (cleanTag && !tags.includes(cleanTag)) {
      tags.push(cleanTag);
    }
  }
  working = working.replace(tagRe, ' ');

  // 8. Assignee: &张三 | owner:张三 | 负责人:张三
  // Note: requires at least 1 non-space char directly after `&`, so "礼物 & 纪念日" stays untouched!
  const assigneeRe = /(?:^|\s)(?:&|(?:owner|负责人)[:：])([^\s#@!&]+)(?=\s|$)/gi;
  let assigneeMatch: RegExpExecArray | null;
  while ((assigneeMatch = assigneeRe.exec(working)) !== null) {
    const cleanOwner = assigneeMatch[1].trim();
    if (cleanOwner) {
      assignee = cleanOwner;
    }
  }
  working = working.replace(assigneeRe, ' ');

  const cleanTitle = working.replace(/\s+/g, ' ').trim();

  let isPastTodayTime = false;
  let tomorrowShiftIso: string | null = null;
  let tomorrowShiftDisplay: string | null = null;

  if (deadlineDate && isBareTodayTime && deadlineDate.getTime() < now.getTime()) {
    isPastTodayTime = true;
    const shifted = new Date(deadlineDate.getTime() + 86400_000);
    tomorrowShiftIso = formatLocalIso(shifted);
    tomorrowShiftDisplay = formatDisplayDateTime(shifted);
  }

  return {
    cleanTitle,
    tags,
    assignee,
    priority,
    urgency,
    deadlineAt: deadlineDate ? formatLocalIso(deadlineDate) : null,
    deadlineDisplay: deadlineDate ? formatDisplayDateTime(deadlineDate) : null,
    isPastTodayTime,
    tomorrowShiftIso,
    tomorrowShiftDisplay,
    hasDuePickerTrigger,
  };
}

/** Remove the `due-` token cleanly from raw input after calendar selection. */
export function stripDueTriggerToken(raw: string): string {
  return raw.replace(/(?:^|\s)due-(?=$|\s)/gi, ' ').replace(/\s+/g, ' ').trim();
}

export interface ActiveTriggerToken {
  kind: '#' | '!' | '@' | '&';
  query: string;
  start: number;
  end: number;
}

/**
 * Detect whether the cursor is currently typing a `#`, `!`, `@`, or `&` token for autocomplete popup.
 */
export function detectActiveTriggerToken(
  raw: string,
  caretPos: number
): ActiveTriggerToken | null {
  const pos = Math.max(0, Math.min(raw.length, caretPos));
  const before = raw.slice(0, pos);
  const match = before.match(/(?:^|\s)([#!@&])([^\s#!@&]*)$/);
  if (!match) return null;
  const kind = match[1] as '#' | '!' | '@' | '&';
  const query = match[2] ?? '';
  const tokenText = `${kind}${query}`;
  const start = pos - tokenText.length;
  return { kind, query, start, end: pos };
}
