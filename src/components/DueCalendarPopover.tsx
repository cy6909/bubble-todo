import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronLeft, ChevronRight, Clock, Minus, Plus } from 'lucide-react';
import { formatDisplayDateTime, formatLocalIso, pad2, parseIsoDate } from '../lib/time';

interface DueCalendarPopoverProps {
  initialIso?: string | null;
  anchorRef?: React.RefObject<HTMLElement>;
  onConfirm: (iso: string, display: string) => void;
  onCancel: () => void;
  className?: string;
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const POPOVER_WIDTH = 276;
const VIEWPORT_MARGIN = 8;

/**
 * Mounted-on-demand Y/M/D calendar + exact HH:MM:SS precision time picker.
 * - Rendered in a viewport-clamped portal so the Confirm footer is NEVER clipped in compact windows.
 * - Pressing Enter from anywhere while open immediately confirms & saves the selected date/time.
 * - Supports quick year/month switching, Today/Tomorrow shortcuts, keyboard input, mouse wheel, and +/- steppers.
 */
export const DueCalendarPopover: React.FC<DueCalendarPopoverProps> = ({
  initialIso,
  anchorRef,
  onConfirm,
  onCancel,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  const initialDate = useMemo(() => {
    const parsed = parseIsoDate(initialIso);
    if (parsed) return parsed;
    const d = new Date();
    d.setMinutes(d.getMinutes() + 60, 0, 0);
    return d;
  }, [initialIso]);

  const [viewYear, setViewYear] = useState(initialDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(initialDate.getMonth()); // 0..11
  const [selectedDay, setSelectedDay] = useState({
    year: initialDate.getFullYear(),
    month: initialDate.getMonth(),
    day: initialDate.getDate(),
  });
  const [hour, setHour] = useState(initialDate.getHours());
  const [minute, setMinute] = useState(initialDate.getMinutes());
  const [second, setSecond] = useState(initialDate.getSeconds());
  const [pos, setPos] = useState<{ top: number; left: number; ready: boolean }>({
    top: VIEWPORT_MARGIN,
    left: VIEWPORT_MARGIN,
    ready: false,
  });

  const handleConfirm = useCallback(() => {
    const dt = new Date(
      selectedDay.year,
      selectedDay.month,
      selectedDay.day,
      Math.max(0, Math.min(23, hour)),
      Math.max(0, Math.min(59, minute)),
      Math.max(0, Math.min(59, second)),
      0
    );
    onConfirm(formatLocalIso(dt), formatDisplayDateTime(dt));
  }, [hour, minute, onConfirm, second, selectedDay.day, selectedDay.month, selectedDay.year]);

  const confirmRef = useRef(handleConfirm);
  confirmRef.current = handleConfirm;
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;

  // Compute viewport-clamped coordinates so the footer Confirm button is always visible even at 360px height
  const updatePosition = useCallback(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const popRect = containerRef.current?.getBoundingClientRect();
    const popW = popRect?.width || POPOVER_WIDTH;
    const popH = popRect?.height || 296;

    const anchorRect = anchorRef?.current?.getBoundingClientRect();
    let left = anchorRect ? anchorRect.left : (vw - popW) / 2;
    let top = anchorRect ? anchorRect.bottom + 6 : (vh - popH) / 2;

    // Flip above anchor if placing below overflows bottom and above has more room
    if (anchorRect && top + popH > vh - VIEWPORT_MARGIN) {
      const aboveTop = anchorRect.top - popH - 6;
      if (aboveTop >= VIEWPORT_MARGIN) {
        top = aboveTop;
      } else {
        top = Math.max(VIEWPORT_MARGIN, vh - popH - VIEWPORT_MARGIN);
      }
    }

    left = Math.max(VIEWPORT_MARGIN, Math.min(left, vw - popW - VIEWPORT_MARGIN));
    top = Math.max(VIEWPORT_MARGIN, Math.min(top, vh - popH - VIEWPORT_MARGIN));

    setPos({ top: Math.round(top), left: Math.round(left), ready: true });
  }, [anchorRef]);

  useLayoutEffect(() => {
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [updatePosition, viewYear, viewMonth]);

  // Global outside-click, Escape cancel, and Enter confirm (strictly cleaned up on unmount)
  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      if (anchorRef?.current?.contains(target)) return;
      cancelRef.current();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancelRef.current();
        return;
      }
      if (e.key === 'Enter') {
        // Respect explicit cancel button activation or open native <select> dropdown selection
        if (document.activeElement === cancelBtnRef.current) return;
        if (document.activeElement instanceof HTMLSelectElement) return;
        e.preventDefault();
        e.stopPropagation();
        confirmRef.current();
      }
    };
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [anchorRef]);

  const calendarCells = useMemo(() => {
    const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<number | null> = [];
    for (let i = 0; i < firstWeekday; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(d);
    return cells;
  }, [viewYear, viewMonth]);

  const today = useMemo(() => new Date(), []);

  const stepMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const applyQuickOffset = (daysOffset: number, resetTime?: [number, number, number]) => {
    const base = new Date();
    base.setDate(base.getDate() + daysOffset);
    setViewYear(base.getFullYear());
    setViewMonth(base.getMonth());
    setSelectedDay({
      year: base.getFullYear(),
      month: base.getMonth(),
      day: base.getDate(),
    });
    if (resetTime) {
      setHour(resetTime[0]);
      setMinute(resetTime[1]);
      setSecond(resetTime[2]);
    }
  };

  const adjustTimeBySeconds = (deltaSec: number) => {
    const d = new Date(
      selectedDay.year,
      selectedDay.month,
      selectedDay.day,
      hour,
      minute,
      second,
      0
    );
    d.setSeconds(d.getSeconds() + deltaSec);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
    setSelectedDay({ year: d.getFullYear(), month: d.getMonth(), day: d.getDate() });
    setHour(d.getHours());
    setMinute(d.getMinutes());
    setSecond(d.getSeconds());
  };

  const wrapUnit = (val: number, max: number) => ((val % max) + max) % max;

  const content = (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="选择截止日期与时间"
      className={`glass-popover w-[276px] max-h-[calc(100vh-16px)] flex flex-col overflow-hidden text-xs select-none z-[100] ${className}`}
      style={{
        position: 'fixed',
        top: pos.top,
        left: pos.left,
        visibility: pos.ready ? 'visible' : 'hidden',
        color: 'var(--text-primary)',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Scrollable Body (fits without scroll at >=320px window height; scrolls gracefully if ultra-short) */}
      <div className="p-2.5 pb-1.5 overflow-y-auto">
        {/* Year & Month Header */}
        <div className="flex items-center justify-between mb-1.5">
          <div className="flex items-center gap-1">
            <select
              aria-label="年份"
              value={viewYear}
              onChange={(e) => setViewYear(Number(e.target.value))}
              className="bg-transparent font-semibold text-xs rounded px-1 py-0.5 outline-none cursor-pointer"
              style={{ color: 'var(--text-primary)' }}
            >
              {Array.from({ length: 7 }, (_, i) => today.getFullYear() - 1 + i).map((y) => (
                <option key={y} value={y} style={{ background: 'var(--popover-bg)' }}>
                  {y}年
                </option>
              ))}
            </select>
            <select
              aria-label="月份"
              value={viewMonth}
              onChange={(e) => setViewMonth(Number(e.target.value))}
              className="bg-transparent font-semibold text-xs rounded px-1 py-0.5 outline-none cursor-pointer"
              style={{ color: 'var(--text-primary)' }}
            >
              {Array.from({ length: 12 }, (_, m) => (
                <option key={m} value={m} style={{ background: 'var(--popover-bg)' }}>
                  {m + 1}月
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => stepMonth(-1)}
              className="p-1 rounded-md transition-colors hover:opacity-80"
              style={{ background: 'var(--btn-bg)' }}
              title="上个月"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => stepMonth(1)}
              className="p-1 rounded-md transition-colors hover:opacity-80"
              style={{ background: 'var(--btn-bg)' }}
              title="下个月"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Weekday Row */}
        <div
          className="grid grid-cols-7 text-center text-[11px] mb-0.5"
          style={{ color: 'var(--text-muted)' }}
        >
          {WEEKDAYS.map((w) => (
            <div key={w} className="py-0.5">
              {w}
            </div>
          ))}
        </div>

        {/* Calendar Days Grid */}
        <div className="grid grid-cols-7 gap-0.5 mb-2 text-center">
          {calendarCells.map((day, idx) => {
            if (day === null) return <div key={`e-${idx}`} />;
            const isSelected =
              selectedDay.year === viewYear &&
              selectedDay.month === viewMonth &&
              selectedDay.day === day;
            const isToday =
              today.getFullYear() === viewYear &&
              today.getMonth() === viewMonth &&
              today.getDate() === day;
            return (
              <button
                key={`${viewYear}-${viewMonth}-${day}`}
                type="button"
                onClick={() => setSelectedDay({ year: viewYear, month: viewMonth, day })}
                onDoubleClick={() => {
                  const dt = new Date(
                    viewYear,
                    viewMonth,
                    day,
                    Math.max(0, Math.min(23, hour)),
                    Math.max(0, Math.min(59, minute)),
                    Math.max(0, Math.min(59, second)),
                    0
                  );
                  onConfirm(formatLocalIso(dt), formatDisplayDateTime(dt));
                }}
                className="h-6 w-6 mx-auto rounded-lg text-xs font-medium transition-all flex items-center justify-center"
                style={
                  isSelected
                    ? {
                        background: 'var(--accent)',
                        color: '#FFFFFF',
                        boxShadow: '0 2px 8px var(--card-critical-glow)',
                      }
                    : isToday
                    ? {
                        border: '1px solid var(--accent)',
                        color: 'var(--accent)',
                      }
                    : { color: 'var(--text-primary)' }
                }
              >
                {day}
              </button>
            );
          })}
        </div>

        {/* Exact HH:MM:SS Time Picker (keyboard + wheel + +/- steppers) */}
        <div
          className="flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-xl"
          style={{ background: 'var(--btn-bg)', border: '1px solid var(--chip-border)' }}
        >
          <div className="flex items-center gap-1 font-mono text-xs">
            <Clock className="w-3.5 h-3.5 mr-0.5 opacity-60" />
            <input
              type="text"
              inputMode="numeric"
              aria-label="小时"
              value={pad2(hour)}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => {
                const n = parseInt(e.target.value.replace(/\D/g, ''), 10);
                if (!Number.isNaN(n)) setHour(Math.min(23, Math.max(0, n)));
              }}
              onWheel={(e) => {
                e.preventDefault();
                setHour((h) => wrapUnit(h + (e.deltaY < 0 ? 1 : -1), 24));
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setHour((h) => wrapUnit(h + 1, 24));
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setHour((h) => wrapUnit(h - 1, 24));
                }
              }}
              className="w-7 text-center rounded py-0.5 font-semibold outline-none"
              style={{ background: 'var(--input-bg)', color: 'var(--text-primary)' }}
            />
            <span>:</span>
            <input
              type="text"
              inputMode="numeric"
              aria-label="分钟"
              value={pad2(minute)}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => {
                const n = parseInt(e.target.value.replace(/\D/g, ''), 10);
                if (!Number.isNaN(n)) setMinute(Math.min(59, Math.max(0, n)));
              }}
              onWheel={(e) => {
                e.preventDefault();
                setMinute((m) => wrapUnit(m + (e.deltaY < 0 ? 1 : -1), 60));
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setMinute((m) => wrapUnit(m + 1, 60));
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setMinute((m) => wrapUnit(m - 1, 60));
                }
              }}
              className="w-7 text-center rounded py-0.5 font-semibold outline-none"
              style={{ background: 'var(--input-bg)', color: 'var(--text-primary)' }}
            />
            <span>:</span>
            <input
              type="text"
              inputMode="numeric"
              aria-label="秒"
              value={pad2(second)}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => {
                const n = parseInt(e.target.value.replace(/\D/g, ''), 10);
                if (!Number.isNaN(n)) setSecond(Math.min(59, Math.max(0, n)));
              }}
              onWheel={(e) => {
                e.preventDefault();
                setSecond((s) => wrapUnit(s + (e.deltaY < 0 ? 1 : -1), 60));
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSecond((s) => wrapUnit(s + 1, 60));
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSecond((s) => wrapUnit(s - 1, 60));
                }
              }}
              className="w-7 text-center rounded py-0.5 font-semibold outline-none"
              style={{ background: 'var(--input-bg)', color: 'var(--text-primary)' }}
            />
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => adjustTimeBySeconds(-15 * 60)}
              className="w-6 h-6 rounded-md flex items-center justify-center transition-colors hover:opacity-80"
              style={{ background: 'var(--input-bg)', border: '1px solid var(--chip-border)' }}
              title="-15 分钟"
            >
              <Minus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => adjustTimeBySeconds(15 * 60)}
              className="w-6 h-6 rounded-md flex items-center justify-center transition-colors hover:opacity-80"
              style={{ background: 'var(--input-bg)', border: '1px solid var(--chip-border)' }}
              title="+15 分钟"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Sticky Footer Quick Buttons + Always-Visible Confirm (Enter) */}
      <div
        className="flex items-center justify-between gap-1.5 px-2.5 py-2 shrink-0"
        style={{ borderTop: '1px solid var(--chip-border)' }}
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => applyQuickOffset(0)}
            className="px-2 py-1 rounded-lg text-[11px] font-medium transition-colors"
            style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
          >
            今天
          </button>
          <button
            type="button"
            onClick={() => applyQuickOffset(1, [10, 0, 0])}
            className="px-2 py-1 rounded-lg text-[11px] font-medium transition-colors"
            style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
          >
            明天
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={onCancel}
            className="px-2 py-1 rounded-lg text-[11px] font-medium"
            style={{ color: 'var(--text-muted)' }}
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-white transition-transform active:scale-95"
            style={{ background: 'var(--accent)' }}
            title="确认时间（亦可直接按 Enter 确认）"
          >
            <Check className="w-3 h-3" />
            <span>确认 ↵</span>
          </button>
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(content, document.body);
  }
  return content;
};
