import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Minus, Plus, Clock } from 'lucide-react';
import { formatDisplayDateTime, formatLocalIso, pad2, parseIsoDate } from '../lib/time';

interface DueCalendarPopoverProps {
  initialIso?: string | null;
  onConfirm: (iso: string, display: string) => void;
  onCancel: () => void;
  className?: string;
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

/**
 * Mounted-on-demand Y/M/D calendar + exact HH:MM:SS precision time picker.
 * Supports quick year/month switching, Today/Tomorrow shortcuts, keyboard input, mouse wheel, and +/- steppers.
 */
export const DueCalendarPopover: React.FC<DueCalendarPopoverProps> = ({
  initialIso,
  onConfirm,
  onCancel,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);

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

  // Strictly clean up outside-click and Escape listeners on unmount
  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onCancel();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onCancel]);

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

  const handleConfirm = () => {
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
  };

  const wrapUnit = (val: number, max: number) => ((val % max) + max) % max;

  return (
    <div
      ref={containerRef}
      className={`glass-popover w-[276px] p-3 text-xs select-none z-50 ${className}`}
      style={{ color: 'var(--text-primary)' }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Year & Month Header */}
      <div className="flex items-center justify-between mb-2">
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
        className="grid grid-cols-7 text-center text-[11px] mb-1"
        style={{ color: 'var(--text-muted)' }}
      >
        {WEEKDAYS.map((w) => (
          <div key={w} className="py-0.5">
            {w}
          </div>
        ))}
      </div>

      {/* Calendar Days Grid */}
      <div className="grid grid-cols-7 gap-0.5 mb-2.5 text-center">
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
              className="h-7 w-7 mx-auto rounded-lg text-xs font-medium transition-all flex items-center justify-center"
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
        className="flex items-center justify-between gap-1.5 p-2 rounded-xl mb-2.5"
        style={{ background: 'var(--btn-bg)', border: '1px solid var(--chip-border)' }}
      >
        <div className="flex items-center gap-1 font-mono text-xs">
          <Clock className="w-3.5 h-3.5 mr-0.5 opacity-60" />
          <input
            type="text"
            inputMode="numeric"
            aria-label="小时"
            value={pad2(hour)}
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
              } else if (e.key === 'Enter') {
                e.preventDefault();
                handleConfirm();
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
              } else if (e.key === 'Enter') {
                e.preventDefault();
                handleConfirm();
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
              } else if (e.key === 'Enter') {
                e.preventDefault();
                handleConfirm();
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

      {/* Footer Quick Buttons + Confirm */}
      <div className="flex items-center justify-between gap-1.5">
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
            type="button"
            onClick={onCancel}
            className="px-2.5 py-1 rounded-lg text-[11px] font-medium"
            style={{ color: 'var(--text-muted)' }}
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="px-3 py-1 rounded-lg text-[11px] font-semibold text-white transition-transform active:scale-95"
            style={{ background: 'var(--accent)' }}
          >
            确认
          </button>
        </div>
      </div>
    </div>
  );
};
