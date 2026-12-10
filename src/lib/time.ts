/**
 * Local date/time formatting and relative countdown helpers.
 */

export function pad2(n: number): string {
  return String(Math.floor(Math.abs(n))).padStart(2, '0');
}

/** Format a local Date as ISO-8601 with local timezone offset, exact to seconds. */
export function formatLocalIso(date: Date): string {
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const mm = pad2(date.getMinutes());
  const ss = pad2(date.getSeconds());
  const tzMin = -date.getTimezoneOffset();
  const sign = tzMin >= 0 ? '+' : '-';
  const tzH = pad2(Math.floor(Math.abs(tzMin) / 60));
  const tzM = pad2(Math.abs(tzMin) % 60);
  return `${y}-${m}-${d}T${hh}:${mm}:${ss}${sign}${tzH}:${tzM}`;
}

/** Format as human-friendly `YYYY-MM-DD HH:MM:SS` for time capsules. */
export function formatDisplayDateTime(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(
    date.getHours()
  )}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export function parseIsoDate(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  const normalized = raw.trim().replace(' ', 'T');
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Format deadline chip shown on task bubble cards (e.g., "已逾期 20m", "剩余 1.5h", "19:30", "明天"). */
export function formatDeadlineBadge(
  deadlineIso: string | null,
  now: Date = new Date()
): { text: string; urgent: boolean; overdue: boolean } | null {
  const dl = parseIsoDate(deadlineIso);
  if (!dl) return null;

  const diffSec = Math.floor((dl.getTime() - now.getTime()) / 1000);
  if (diffSec <= 0) {
    const absMin = Math.max(1, Math.floor(Math.abs(diffSec) / 60));
    if (absMin < 60) {
      return { text: `已逾期 ${absMin}m`, urgent: true, overdue: true };
    }
    const hrs = (absMin / 60).toFixed(1).replace(/\.0$/, '');
    if (absMin < 24 * 60) {
      return { text: `已逾期 ${hrs}h`, urgent: true, overdue: true };
    }
    const days = Math.floor(absMin / (24 * 60));
    return { text: `已逾期 ${days}天`, urgent: true, overdue: true };
  }

  // Within 6 hours -> show countdown (exact seconds in final 5 minutes for live urgency clarity!)
  if (diffSec <= 6 * 3600) {
    if (diffSec < 60) {
      return { text: `剩余 ${Math.max(1, diffSec)}s`, urgent: true, overdue: false };
    }
    if (diffSec <= 5 * 60) {
      const m = Math.floor(diffSec / 60);
      const s = diffSec % 60;
      return { text: `剩余 ${m}m${pad2(s)}s`, urgent: true, overdue: false };
    }
    if (diffSec < 3600) {
      const mins = Math.max(1, Math.ceil(diffSec / 60));
      return { text: `剩余 ${mins}m`, urgent: diffSec <= 10 * 60, overdue: false };
    }
    const hrs = (diffSec / 3600).toFixed(1).replace(/\.0$/, '');
    return { text: `剩余 ${hrs}h`, urgent: diffSec <= 2 * 3600, overdue: false };
  }

  const sameDay =
    dl.getFullYear() === now.getFullYear() &&
    dl.getMonth() === now.getMonth() &&
    dl.getDate() === now.getDate();

  if (sameDay) {
    return {
      text: `${pad2(dl.getHours())}:${pad2(dl.getMinutes())}`,
      urgent: false,
      overdue: false,
    };
  }

  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const isTomorrow =
    dl.getFullYear() === tomorrow.getFullYear() &&
    dl.getMonth() === tomorrow.getMonth() &&
    dl.getDate() === tomorrow.getDate();

  if (isTomorrow) {
    const tStr = `${pad2(dl.getHours())}:${pad2(dl.getMinutes())}`;
    return {
      text: tStr === '23:59' ? '明天' : `明天 ${tStr}`,
      urgent: false,
      overdue: false,
    };
  }

  return {
    text: `${pad2(dl.getMonth() + 1)}-${pad2(dl.getDate())} ${pad2(dl.getHours())}:${pad2(
      dl.getMinutes()
    )}`,
    urgent: false,
    overdue: false,
  };
}
