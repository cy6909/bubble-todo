import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Eye,
  EyeOff,
} from 'lucide-react';
import {
  buildTimelineDateKeys,
  formatDayShortLabel,
  formatLocalDateKey,
  parseDateKey,
  type DayTaskSummary,
} from '../lib/dateView';

interface DateTimelineBarProps {
  selectedDate: string;
  todayKey: string;
  summaryMap: Map<string, DayTaskSummary>;
  selectedStats: DayTaskSummary;
  showEmptyPools: boolean;
  compactAmbient?: boolean;
  deepHidden?: boolean;
  deepHideOpacity?: number;
  onSelectDate: (dateKey: string) => void;
  onToggleShowEmptyPools: () => void;
  onLockPopover?: (locked: boolean) => void;
  onLockSurface?: (locked: boolean) => void;
  onEnterSurface?: () => void;
  onLeaveSurface?: () => void;
}

const CALENDAR_WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

/**
 * Interactive horizontal date dial + adjacent monthly calendar popover:
 * - Supports left-button horizontal drag-scrolling AND Ctrl+Wheel (plus normal wheel/trackpad) sliding.
 * - Marks every date carrying active (`todo`) or completed (`done`) tasks with a distinct status dot.
 * - Includes an adjacent portal calendar grid with dot markers for jumping straight to any month/day.
 */
export const DateTimelineBar: React.FC<DateTimelineBarProps> = ({
  selectedDate,
  todayKey,
  summaryMap,
  selectedStats,
  showEmptyPools,
  compactAmbient = false,
  deepHidden = false,
  deepHideOpacity = 0.24,
  onSelectDate,
  onToggleShowEmptyPools,
  onLockPopover,
  onLockSurface,
  onEnterSurface,
  onLeaveSurface,
}) => {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const calButtonRef = useRef<HTMLButtonElement>(null);
  const calPopoverRef = useRef<HTMLDivElement>(null);

  const [isDragging, setIsDragging] = useState(false);
  const suppressClickUntilRef = useRef(0);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState({ left: 16, top: 140 });

  const initialCalDate = useMemo(() => parseDateKey(selectedDate), [selectedDate]);
  const [calYear, setCalYear] = useState(initialCalDate.getFullYear());
  const [calMonth, setCalMonth] = useState(initialCalDate.getMonth());

  const dateKeys = useMemo(
    () => buildTimelineDateKeys(selectedDate, summaryMap, todayKey),
    [selectedDate, summaryMap, todayKey]
  );

  const hasCenteredOnceRef = useRef(false);

  // Immediately center selectedDate on initial mount ('auto'), then smoothly track later changes ('smooth')
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const btn = el.querySelector<HTMLButtonElement>(`[data-date-key="${selectedDate}"]`);
    if (btn) {
      const targetLeft = btn.offsetLeft - el.clientWidth / 2 + btn.offsetWidth / 2;
      el.scrollTo({
        left: Math.max(0, targetLeft),
        behavior: hasCenteredOnceRef.current ? 'smooth' : 'auto',
      });
      hasCenteredOnceRef.current = true;
    }
  }, [selectedDate]);

  // Attach native non-passive wheel listener so Ctrl+Wheel slides horizontally without zooming WebView2!
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const delta =
        Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (e.ctrlKey || delta !== 0) {
        e.preventDefault();
        e.stopPropagation();
        el.scrollLeft += delta * (e.ctrlKey ? 1.25 : 0.9);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Mouse left-drag horizontal sliding (with 5px movement threshold so single clicks always select cleanly)
  const startMouseDrag = (e: React.MouseEvent) => {
    if (e.button !== 0 || !scrollerRef.current) return;
    const el = scrollerRef.current;
    const startX = e.clientX;
    const startScroll = el.scrollLeft;
    let moved = false;

    const onMove = (mv: MouseEvent) => {
      const dx = mv.clientX - startX;
      if (!moved && Math.abs(dx) > 5) {
        moved = true;
        setIsDragging(true);
      }
      if (moved) {
        el.scrollLeft = startScroll - dx;
      }
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (moved) {
        setIsDragging(false);
        suppressClickUntilRef.current = Date.now() + 90;
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Sync calendar month & viewport position when opening
  const openOrToggleCalendar = () => {
    if (calendarOpen) {
      setCalendarOpen(false);
      return;
    }
    const selDt = parseDateKey(selectedDate);
    setCalYear(selDt.getFullYear());
    setCalMonth(selDt.getMonth());
    if (calButtonRef.current) {
      const rect = calButtonRef.current.getBoundingClientRect();
      const popW = 286;
      const popH = 310;
      const left = Math.max(12, Math.min(window.innerWidth - popW - 12, rect.right - popW));
      const top = Math.max(12, Math.min(window.innerHeight - popH - 12, rect.bottom + 8));
      setPopoverPos({ left, top });
    }
    setCalendarOpen(true);
  };

  useEffect(() => {
    if (!calendarOpen) return;
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        calPopoverRef.current?.contains(target) ||
        calButtonRef.current?.contains(target)
      ) {
        return;
      }
      setCalendarOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCalendarOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [calendarOpen]);

  // Only lock Active Mode when calendar is opened in Active Mode; in Hidden Mode hold Ambient surface instead!
  useEffect(() => {
    onLockPopover?.(!compactAmbient && calendarOpen);
  }, [calendarOpen, compactAmbient, onLockPopover]);

  useEffect(() => {
    onLockSurface?.(isDragging || calendarOpen);
  }, [calendarOpen, isDragging, onLockSurface]);

  useEffect(() => {
    return () => {
      onLockPopover?.(false);
      onLockSurface?.(false);
    };
  }, [onLockPopover, onLockSurface]);

  const calendarCells = useMemo(() => {
    const first = new Date(calYear, calMonth, 1);
    const startOffset = (first.getDay() + 6) % 7; // Monday = 0
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const cells: Array<{ key: string | null; day: number | null }> = [];
    for (let i = 0; i < startOffset; i += 1) cells.push({ key: null, day: null });
    for (let d = 1; d <= daysInMonth; d += 1) {
      cells.push({
        key: formatLocalDateKey(new Date(calYear, calMonth, d)),
        day: d,
      });
    }
    return cells;
  }, [calMonth, calYear]);

  const stepMonth = (delta: number) => {
    const d = new Date(calYear, calMonth + delta, 1);
    setCalYear(d.getFullYear());
    setCalMonth(d.getMonth());
  };

  return (
    <div
      onMouseEnter={onEnterSurface}
      onMouseLeave={onLeaveSurface}
      className={
        compactAmbient
          ? 'px-2.5 py-1.5 rounded-2xl flex items-center gap-1.5 text-xs shrink-0 relative z-20 transition-opacity duration-200'
          : 'glass-shell px-3 py-1.5 flex items-center gap-2 text-xs shrink-0 relative z-20'
      }
      style={
        compactAmbient
          ? {
              background: 'var(--lane-header-ambient-bg)',
              boxShadow: 'var(--lane-header-ambient-shadow)',
              border: '1px solid var(--chip-border)',
              opacity: deepHidden ? Math.max(0.24, deepHideOpacity) : 0.96,
            }
          : undefined
      }
    >
      {/* Scroll Left Button */}
      <button
        type="button"
        onClick={() => {
          scrollerRef.current?.scrollBy({ left: -240, behavior: 'smooth' });
        }}
        className="p-1 rounded-full shrink-0 opacity-70 hover:opacity-100 transition-opacity"
        style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
        title="向左滑动日期（也可用鼠标左右拖动或 Ctrl + 滚轮）"
      >
        <ChevronLeft className="w-3.5 h-3.5" />
      </button>

      {/* Horizontal Date Wheel / Dial Scroller */}
      <div
        ref={scrollerRef}
        onMouseDown={startMouseDrag}
        className={`flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto py-0.5 select-none ${
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
        style={{ scrollbarWidth: 'none' }}
        title="按住鼠标左右拖动，或按住 Ctrl + 滚轮滑动日期；点击某日查看当天待办（含已完成）"
      >
        {dateKeys.map((dk, idx) => {
          const isSelected = dk === selectedDate;
          const isToday = dk === todayKey;
          const dt = parseDateKey(dk);
          const dayNum = dt.getDate();
          const showMonth = idx === 0 || dayNum === 1;
          const stats = summaryMap.get(dk);
          const hasTodo = (stats?.todo ?? 0) > 0;
          const hasDoneOnly = !hasTodo && (stats?.done ?? 0) > 0;

          return (
            <React.Fragment key={dk}>
              {showMonth && (
                <span
                  className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold shrink-0"
                  style={{
                    background: 'var(--chip-bg)',
                    color: 'var(--text-muted)',
                  }}
                >
                  {dt.getMonth() + 1}月
                </span>
              )}
              <button
                type="button"
                data-date-key={dk}
                onClick={() => {
                  if (Date.now() < suppressClickUntilRef.current) return;
                  onSelectDate(dk);
                }}
                className="relative flex flex-col items-center justify-center min-w-[46px] px-2.5 py-1 rounded-xl shrink-0 transition-all"
                style={
                  isSelected
                    ? {
                        background: 'var(--btn-active-bg)',
                        color: 'var(--btn-active-text)',
                        border: '1px solid var(--accent)',
                      }
                    : isToday
                    ? {
                        background: 'var(--accent-soft)',
                        color: 'var(--accent)',
                        border: '1px solid transparent',
                      }
                    : {
                        background: 'var(--btn-bg)',
                        color: 'var(--text-secondary)',
                        border: '1px solid transparent',
                      }
                }
                title={
                  stats
                    ? `${dk}：待办 ${stats.todo} · 已完成 ${stats.done}`
                    : `${dk}：暂无记录`
                }
              >
                {/* Task Presence Dot Indicator pinned to top-right corner of the date cell */}
                {(hasTodo || hasDoneOnly) && (
                  <span
                    className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full pointer-events-none"
                    style={{
                      background: hasTodo ? 'var(--accent)' : 'var(--success)',
                    }}
                  />
                )}
                <span className="text-[9.5px] leading-none opacity-80">
                  {formatDayShortLabel(dk, todayKey)}
                </span>
                <span className="text-[12.5px] font-bold font-mono leading-tight mt-0.5">
                  {dayNum}
                </span>
              </button>
            </React.Fragment>
          );
        })}
      </div>

      {/* Scroll Right Button */}
      <button
        type="button"
        onClick={() => {
          scrollerRef.current?.scrollBy({ left: 240, behavior: 'smooth' });
        }}
        className="p-1 rounded-full shrink-0 opacity-70 hover:opacity-100 transition-opacity"
        style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
        title="向右滑动日期（也可用鼠标左右拖动或 Ctrl + 滚轮）"
      >
        <ChevronRight className="w-3.5 h-3.5" />
      </button>

      {/* Jump to Today Pill */}
      {selectedDate !== todayKey && (
        <button
          type="button"
          onClick={() => onSelectDate(todayKey)}
          className="px-2 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 transition-opacity hover:opacity-90"
          style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
          title="回到今天"
        >
          今天
        </button>
      )}

      {/* Adjacent Calendar Picker Button (with month-day dots!) */}
      <button
        ref={calButtonRef}
        type="button"
        onClick={openOrToggleCalendar}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors"
        style={
          calendarOpen
            ? {
                background: 'var(--btn-active-bg)',
                color: 'var(--btn-active-text)',
                border: '1px solid var(--accent)',
              }
            : {
                background: 'var(--btn-bg)',
                color: 'var(--text-primary)',
                border: '1px solid var(--chip-border)',
              }
        }
        title="打开日历表直接选日查看（有待办的日期标有圆点）"
      >
        <CalendarDays className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
        <span className="font-mono">{compactAmbient ? selectedDate.slice(5) : selectedDate}</span>
      </button>

      {/* Selected Day Count Badge + Toggle Empty Pools */}
      <div className="flex items-center gap-1.5 shrink-0 text-[10.5px]">
        <span
          className="hidden md:inline-block px-2 py-1 rounded-full whitespace-nowrap"
          style={{ background: 'var(--chip-bg)', color: 'var(--text-secondary)' }}
        >
          待办 {selectedStats.todo} · 完成 {selectedStats.done}
        </span>
        <button
          type="button"
          onClick={onToggleShowEmptyPools}
          className="p-1 rounded-full opacity-75 hover:opacity-100"
          style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
          title={showEmptyPools ? '隐藏当天空分池' : '显示当天全部分池（含空分池）'}
        >
          {showEmptyPools ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
        </button>
      </div>

      {/* Portal Calendar Popover with Task Dot Markers */}
      {calendarOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={calPopoverRef}
            onMouseEnter={onEnterSurface}
            onMouseLeave={onLeaveSurface}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="glass-popover fixed p-3 w-[286px] z-[9999] text-xs select-none"
            style={{
              left: `${popoverPos.left}px`,
              top: `${popoverPos.top}px`,
            }}
          >
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => stepMonth(-12)}
                  className="p-1 rounded-md hover:opacity-80"
                  style={{ background: 'var(--btn-bg)' }}
                  title="上一年"
                >
                  <ChevronsLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => stepMonth(-1)}
                  className="p-1 rounded-md hover:opacity-80"
                  style={{ background: 'var(--btn-bg)' }}
                  title="上个月"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
              </div>
              <span className="font-semibold text-[12.5px]">
                {calYear} 年 {calMonth + 1} 月
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => stepMonth(1)}
                  className="p-1 rounded-md hover:opacity-80"
                  style={{ background: 'var(--btn-bg)' }}
                  title="下个月"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => stepMonth(12)}
                  className="p-1 rounded-md hover:opacity-80"
                  style={{ background: 'var(--btn-bg)' }}
                  title="下一年"
                >
                  <ChevronsRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-[10px] mb-1" style={{ color: 'var(--text-muted)' }}>
              {CALENDAR_WEEKDAYS.map((w) => (
                <div key={w}>{w}</div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1">
              {calendarCells.map((cell, i) => {
                if (!cell.key || cell.day === null) {
                  return <div key={`blank-${i}`} className="h-8" />;
                }
                const stats = summaryMap.get(cell.key);
                const hasTodo = (stats?.todo ?? 0) > 0;
                const hasDoneOnly = !hasTodo && (stats?.done ?? 0) > 0;
                const isSelected = cell.key === selectedDate;
                const isToday = cell.key === todayKey;

                return (
                  <button
                    key={cell.key}
                    type="button"
                    onClick={() => {
                      onSelectDate(cell.key!);
                      setCalendarOpen(false);
                    }}
                    className="h-8 rounded-lg flex flex-col items-center justify-center transition-colors"
                    style={
                      isSelected
                        ? {
                            background: 'var(--accent)',
                            color: '#FFFFFF',
                            fontWeight: 700,
                          }
                        : isToday
                        ? {
                            background: 'var(--accent-soft)',
                            color: 'var(--accent)',
                            fontWeight: 600,
                          }
                        : {
                            color: 'var(--text-primary)',
                          }
                    }
                    title={
                      stats
                        ? `${cell.key}：待办 ${stats.todo} · 已完成 ${stats.done}`
                        : cell.key
                    }
                  >
                    <span className="text-[11px] leading-none">{cell.day}</span>
                    <span className="h-1.5 flex items-center justify-center mt-0.5">
                      {(hasTodo || hasDoneOnly) && (
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{
                            background: isSelected
                              ? '#FFFFFF'
                              : hasTodo
                              ? 'var(--accent)'
                              : 'var(--success)',
                          }}
                        />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>

            <div
              className="mt-2.5 pt-2 flex items-center justify-between text-[10.5px]"
              style={{ borderTop: '1px solid var(--chip-border)', color: 'var(--text-muted)' }}
            >
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--accent)' }} />
                  有待办
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--success)' }} />
                  已完成
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  onSelectDate(todayKey);
                  setCalendarOpen(false);
                }}
                className="font-semibold hover:underline"
                style={{ color: 'var(--accent)' }}
              >
                回到今天
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
