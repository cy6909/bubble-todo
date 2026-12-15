import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, CornerDownLeft, Eye, Keyboard, PlusCircle, User, X } from 'lucide-react';
import type { Assignee, CreateTaskInput, Pool } from '../types';
import {
  detectActiveTriggerToken,
  parseQuickInput,
  stripDueTriggerToken,
} from '../lib/dueParser';
import { DueCalendarPopover } from './DueCalendarPopover';

interface QuickCaptureProps {
  inputRef: React.RefObject<HTMLInputElement>;
  pools: Pool[];
  assignees: Assignee[];
  windowFocused: boolean;
  seededChar: string | null;
  seededPrefix?: string | null;
  readOnly?: boolean;
  targetLabel?: string;
  placeholderOverride?: string;
  onConsumedSeededChar: () => void;
  onConsumedSeededPrefix?: () => void;
  onCreateTask: (input: CreateTaskInput) => Promise<void>;
  onInteractionLock: (locked: boolean) => void;
}

interface AutocompleteOption {
  id: string;
  label: string;
  sublabel?: string;
  insertValue: string;
  color?: string;
}

const PRIORITY_OPTIONS: AutocompleteOption[] = [
  { id: 'P0', label: '!P0', sublabel: '最高优先 · 立即冒泡置顶', insertValue: '!P0', color: '#E66A5A' },
  { id: 'P1', label: '!P1', sublabel: '高优先 · 醒目层级', insertValue: '!P1', color: '#E39D45' },
  { id: 'P2', label: '!P2', sublabel: '普通优先', insertValue: '!P2', color: '#D9B64E' },
  { id: 'P3', label: '!P3', sublabel: '低优先 · 轻量提醒', insertValue: '!P3', color: '#8E95A0' },
];

const URGENCY_OPTIONS: AutocompleteOption[] = [
  { id: 'high', label: '@高', sublabel: '紧急 · 立即处理', insertValue: '@高', color: '#E66A5A' },
  { id: 'medium', label: '@中', sublabel: '中等紧急', insertValue: '@中', color: '#E39D45' },
  { id: 'low', label: '@低', sublabel: '不紧急', insertValue: '@低', color: '#67B894' },
];

export const QuickCapture: React.FC<QuickCaptureProps> = ({
  inputRef,
  pools,
  assignees,
  windowFocused,
  seededChar,
  seededPrefix = null,
  readOnly = false,
  targetLabel,
  placeholderOverride,
  onConsumedSeededChar,
  onConsumedSeededPrefix,
  onCreateTask,
  onInteractionLock,
}) => {
  const [raw, setRaw] = useState('');
  const [caretPos, setCaretPos] = useState(0);
  const [pickedDeadline, setPickedDeadline] = useState<{ iso: string; display: string } | null>(
    null
  );
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [autocompleteDismissedAt, setAutocompleteDismissedAt] = useState<string | null>(null);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [nowTick, setNowTick] = useState(() => new Date());

  const dueTriggerSeenRef = useRef(false);
  const submittingRef = useRef(false);
  const lastSubmitRef = useRef<{ sig: string; ts: number }>({ sig: '', ts: 0 });
  const inputBoxRef = useRef<HTMLDivElement>(null);

  // Consume initial character typed while waking from Ambient Mode (Issue 4)
  useEffect(() => {
    if (!seededChar) return;
    setRaw((prev) => {
      const next = prev + seededChar;
      setCaretPos(next.length);
      return next;
    });
    setAutocompleteDismissedAt(null);
    onConsumedSeededChar();
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }, [inputRef, onConsumedSeededChar, seededChar]);

  // Consume colleague quick-add prefix (e.g., "&张三 ") when user clicks `+` on a colleague column
  useEffect(() => {
    if (!seededPrefix) return;
    setRaw((prev) => {
      const cleaned = prev.trim();
      const next = cleaned ? `${cleaned} ${seededPrefix}` : seededPrefix;
      setCaretPos(next.length);
      return next;
    });
    setAutocompleteDismissedAt(null);
    onConsumedSeededPrefix?.();
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }, [inputRef, onConsumedSeededPrefix, seededPrefix]);

  const parsed = useMemo(
    () => parseQuickInput(raw, nowTick, pickedDeadline?.iso ?? null),
    [raw, nowTick, pickedDeadline]
  );

  // Detect active `#`, `!`, or `@` token at cursor for autocomplete dropdown (Issue 7)
  const activeTrigger = useMemo(() => {
    if (!isFocused || calendarOpen) return null;
    const tok = detectActiveTriggerToken(raw, caretPos);
    if (!tok) return null;
    const key = `${tok.kind}:${tok.start}:${tok.query}`;
    if (autocompleteDismissedAt === key) return null;
    return tok;
  }, [autocompleteDismissedAt, calendarOpen, caretPos, isFocused, raw]);

  const autocompleteOptions = useMemo<AutocompleteOption[]>(() => {
    if (!activeTrigger) return [];
    const q = activeTrigger.query.trim().toLowerCase();
    if (activeTrigger.kind === '!') {
      return PRIORITY_OPTIONS.filter(
        (o) => !q || o.id.toLowerCase().includes(q) || o.label.toLowerCase().includes(q)
      );
    }
    if (activeTrigger.kind === '@') {
      return URGENCY_OPTIONS.filter(
        (o) =>
          !q ||
          o.id.includes(q) ||
          o.label.toLowerCase().includes(q) ||
          (o.sublabel?.toLowerCase().includes(q) ?? false)
      );
    }
    if (activeTrigger.kind === '&') {
      const baseList: Assignee[] = assignees.some((a) => a.is_self || a.name === '自己')
        ? assignees
        : [
            {
              id: 'self',
              name: '自己',
              color: '#E88B73',
              is_self: true,
              created_at: '',
            },
            ...assignees,
          ];
      return baseList
        .filter((a) => !q || a.name.toLowerCase().includes(q))
        .map((a) => ({
          id: a.id,
          label: `&${a.name}`,
          sublabel: a.is_self ? '默认（自己）' : '已有负责人',
          insertValue: `&${a.name}`,
          color: a.color,
        }));
    }
    // `#` pool / category options — match strictly by pool name or id so brand-new categories like `#学习` are never hijacked
    return pools
      .filter((p) => {
        if (!q) return true;
        return p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q);
      })
      .map((p) => ({
        id: p.id,
        label: `#${p.name}`,
        sublabel: '已有分池',
        insertValue: `#${p.name}`,
        color: p.color,
      }));
  }, [activeTrigger, assignees, pools]);

  // Show a non-blocking "will create new category / assignee" hint when user types a brand-new `#category` or `&assignee`
  const newCategoryHint = useMemo(() => {
    if (!activeTrigger || activeTrigger.kind !== '#') return null;
    const q = activeTrigger.query.trim();
    if (!q) return null;
    const exactExists = pools.some(
      (p) => p.name.toLowerCase() === q.toLowerCase() || p.id.toLowerCase() === q.toLowerCase()
    );
    return exactExists ? null : q;
  }, [activeTrigger, pools]);

  const newAssigneeHint = useMemo(() => {
    if (!activeTrigger || activeTrigger.kind !== '&') return null;
    const q = activeTrigger.query.trim();
    if (!q || q === '自己' || q === '我') return null;
    const exactExists = assignees.some((a) => a.name.toLowerCase() === q.toLowerCase());
    return exactExists ? null : q;
  }, [activeTrigger, assignees]);

  const parsedAssigneeIsNew = useMemo(() => {
    if (!parsed.assignee || parsed.assignee === '自己' || parsed.assignee === '我') return false;
    return !assignees.some((a) => a.name.toLowerCase() === parsed.assignee!.toLowerCase());
  }, [assignees, parsed.assignee]);

  const showAutocompleteMenu =
    activeTrigger !== null &&
    (autocompleteOptions.length > 0 || newCategoryHint !== null || newAssigneeHint !== null);

  useEffect(() => {
    setSelectedIdx(0);
  }, [activeTrigger?.kind, activeTrigger?.query]);

  // Open floating calendar immediately when user types `due-`
  useEffect(() => {
    if (parsed.hasDuePickerTrigger && !dueTriggerSeenRef.current) {
      dueTriggerSeenRef.current = true;
      setCalendarOpen(true);
    } else if (!parsed.hasDuePickerTrigger) {
      dueTriggerSeenRef.current = false;
    }
  }, [parsed.hasDuePickerTrigger]);

  // Release input focus lock immediately whenever the OS window loses focus (user switched to another app)
  useEffect(() => {
    if (!windowFocused) {
      setIsFocused(false);
      setCalendarOpen(false);
      if (inputRef.current && document.activeElement === inputRef.current) {
        inputRef.current.blur();
      }
    }
  }, [inputRef, windowFocused]);

  // Keep active mode locked ONLY while our OS window holds focus AND user is actively focused or picking a date
  useEffect(() => {
    onInteractionLock(windowFocused && (isFocused || calendarOpen || showAutocompleteMenu));
  }, [calendarOpen, isFocused, onInteractionLock, showAutocompleteMenu, windowFocused]);

  // Preview target pool (or new category creation!)
  const poolPrediction = useMemo<{ existing: Pool | null; willCreateName: string | null }>(() => {
    if (!raw.trim() || pools.length === 0) return { existing: null, willCreateName: null };
    if (parsed.tags.length > 0) {
      for (const tag of parsed.tags) {
        const t = tag.toLowerCase();
        const found = pools.find(
          (p) => p.name.toLowerCase() === t || p.id.toLowerCase() === t
        );
        if (found) return { existing: found, willCreateName: null };
      }
      // Issue 7: Unmatched explicit `#tag` creates a new category pool instead of auto-routing into an old pool
      return { existing: null, willCreateName: parsed.tags[0] };
    }
    const titleLc = parsed.cleanTitle.toLowerCase();
    if (titleLc) {
      const found = pools.find((p) =>
        p.match_keywords.some((kw) => kw && titleLc.includes(kw.toLowerCase()))
      );
      if (found) return { existing: found, willCreateName: null };
    }
    return {
      existing: pools.find((p) => p.id === 'inbox') ?? pools[pools.length - 1],
      willCreateName: null,
    };
  }, [parsed.cleanTitle, parsed.tags, pools, raw]);

  const applyAutocompleteOption = (opt: AutocompleteOption) => {
    if (!activeTrigger) return;
    const before = raw.slice(0, activeTrigger.start);
    const after = raw.slice(activeTrigger.end);
    const spacer = after.startsWith(' ') ? '' : ' ';
    const next = `${before}${opt.insertValue}${spacer}${after}`;
    const nextCaret = before.length + opt.insertValue.length + spacer.length;
    setRaw(next);
    setCaretPos(nextCaret);
    setAutocompleteDismissedAt(null);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const insertToken = (token: string) => {
    setNowTick(new Date());
    if (token === 'due-') {
      setCalendarOpen(true);
      inputRef.current?.focus();
      return;
    }
    const sep = raw.length > 0 && !raw.endsWith(' ') ? ' ' : '';
    const next = `${raw}${sep}${token}`;
    setRaw(next);
    setCaretPos(next.length);
    setAutocompleteDismissedAt(null);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(next.length, next.length);
      }
    });
  };

  // Synchronous submit guard + duplicate submission debounce (Issue 5)
  const submitTask = async () => {
    if (submittingRef.current) return;
    const freshParsed = parseQuickInput(raw, new Date(), pickedDeadline?.iso ?? null);
    if (!freshParsed.cleanTitle) return;

    const sig = `${freshParsed.cleanTitle}|${freshParsed.tags.join(',')}|${freshParsed.assignee ?? ''}|${freshParsed.priority ?? 'P2'}|${freshParsed.urgency ?? 'medium'}|${freshParsed.deadlineAt ?? ''}`;
    const nowMs = Date.now();
    if (lastSubmitRef.current.sig === sig && nowMs - lastSubmitRef.current.ts < 1500) {
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    lastSubmitRef.current = { sig, ts: nowMs };
    try {
      await onCreateTask({
        title: freshParsed.cleanTitle,
        priority: freshParsed.priority ?? 'P2',
        urgency: freshParsed.urgency ?? 'medium',
        tags: freshParsed.tags,
        assignee: freshParsed.assignee ?? undefined,
        auto_create_pool: freshParsed.tags.length > 0,
        deadline_at: freshParsed.deadlineAt,
      });
      setRaw('');
      setCaretPos(0);
      setPickedDeadline(null);
      setCalendarOpen(false);
      setAutocompleteDismissedAt(null);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  };

  const handleShiftToTomorrow = () => {
    if (!parsed.tomorrowShiftIso || !parsed.tomorrowShiftDisplay) return;
    const withoutDue = raw
      .replace(/(?:^|\s)due[:\s]+(?:今天|today)?\s*(?:\d{1,2}:\d{2}(?::\d{2})?|\d{4})(?=\s|$)/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    setRaw(withoutDue);
    setCaretPos(withoutDue.length);
    setPickedDeadline({
      iso: parsed.tomorrowShiftIso,
      display: parsed.tomorrowShiftDisplay,
    });
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const handleCalendarConfirm = (iso: string, display: string) => {
    const cleaned = stripDueTriggerToken(raw);
    setRaw(cleaned);
    setCaretPos(cleaned.length);
    setPickedDeadline({ iso, display });
    setCalendarOpen(false);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  };

  const handleCalendarCancel = () => {
    const cleaned = stripDueTriggerToken(raw);
    setRaw(cleaned);
    setCaretPos(cleaned.length);
    setCalendarOpen(false);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const hasContent = raw.trim().length > 0 || pickedDeadline !== null;

  if (readOnly) {
    return (
      <div className="px-3.5 pb-2.5 pt-1.5">
        <div
          className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-[11.5px]"
          style={{
            background: 'var(--btn-bg)',
            border: '1px solid var(--chip-border)',
            color: 'var(--text-secondary)',
          }}
        >
          <span className="inline-flex items-center gap-1.5 truncate">
            <Eye className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
            <span className="truncate">
              正在查看 <b>{targetLabel || '同事'}</b> 的待办（对方当前为只读共享，可点击卡片查看备注或按负责人筛选）
            </span>
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="px-3.5 pb-3 pt-1 relative">
      <div className="relative">
        <div
          ref={inputBoxRef}
          className="flex items-center gap-2 px-3 py-2 rounded-2xl transition-all"
          style={{
            background: 'var(--input-bg)',
            border: `1px solid ${isFocused ? 'var(--input-focus-border)' : 'var(--input-border)'}`,
            boxShadow: isFocused ? 'var(--input-focus-glow)' : 'none',
          }}
        >
          <Keyboard className="w-4 h-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
          <input
            ref={inputRef}
            type="text"
            value={raw}
            onFocus={(e) => {
              setIsFocused(true);
              setCaretPos(e.currentTarget.selectionStart ?? raw.length);
              setNowTick(new Date());
            }}
            onBlur={() => {
              // Small delay so mousedown on autocomplete options fires cleanly before blur closes menu
              window.setTimeout(() => {
                if (document.activeElement !== inputRef.current) {
                  setIsFocused(false);
                }
              }, 120);
            }}
            onClick={(e) => setCaretPos(e.currentTarget.selectionStart ?? raw.length)}
            onKeyUp={(e) => setCaretPos(e.currentTarget.selectionStart ?? raw.length)}
            onChange={(e) => {
              setRaw(e.target.value);
              setCaretPos(e.target.selectionStart ?? e.target.value.length);
              setAutocompleteDismissedAt(null);
              setNowTick(new Date());
            }}
            onKeyDown={(e) => {
              // Guard Chinese IME composition (Issue 5)
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;

              // Keyboard navigation for `#` / `!` / `@` autocomplete dropdown (Issue 7)
              if (showAutocompleteMenu && autocompleteOptions.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSelectedIdx((i) => (i + 1) % autocompleteOptions.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSelectedIdx((i) => (i - 1 + autocompleteOptions.length) % autocompleteOptions.length);
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault();
                  const chosen = autocompleteOptions[selectedIdx] ?? autocompleteOptions[0];
                  if (chosen) applyAutocompleteOption(chosen);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  if (activeTrigger) {
                    setAutocompleteDismissedAt(
                      `${activeTrigger.kind}:${activeTrigger.start}:${activeTrigger.query}`
                    );
                  }
                  return;
                }
              }

              if (e.key === 'Enter' && !calendarOpen) {
                e.preventDefault();
                void submitTask();
              } else if (e.key === 'Escape') {
                if (calendarOpen) {
                  handleCalendarCancel();
                } else {
                  inputRef.current?.blur();
                }
              }
            }}
            placeholder={
              placeholderOverride
                ? placeholderOverride
                : targetLabel
                ? `向「${targetLabel}」协作录入待办... #分类 / &负责人 / !优先级 / @紧急度 / due-`
                : '输入待办... #分类 / &负责人 / !优先级 / @紧急度 / due- 选时间'
            }
            className="flex-1 bg-transparent outline-none text-[13px]"
            style={{ color: 'var(--text-primary)' }}
          />

          {/* Structured Time Capsule */}
          {pickedDeadline && (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono font-medium shrink-0"
              style={{
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
              }}
            >
              <Calendar className="w-3 h-3" />
              <span>{pickedDeadline.display}</span>
              <button
                type="button"
                onClick={() => setPickedDeadline(null)}
                className="hover:opacity-70"
                title="移除截止时间"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}

          {hasContent && (
            <button
              type="button"
              disabled={submitting || !parsed.cleanTitle}
              onClick={() => void submitTask()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-semibold text-white transition-transform active:scale-95 disabled:opacity-40 shrink-0"
              style={{ background: 'var(--accent)' }}
              title="回车快速创建"
            >
              <CornerDownLeft className="w-3 h-3" />
              <span>录入</span>
            </button>
          )}
        </div>

        {/* Floating `#` / `!` / `@` Autocomplete Dropdown (Issue 7) */}
        {showAutocompleteMenu && (
          <div
            className="glass-popover absolute left-0 top-[46px] w-80 max-w-[92vw] p-1.5 z-50 text-xs"
            onMouseDown={(e) => e.preventDefault()}
          >
            <div
              className="flex items-center justify-between gap-2 px-2 py-1 text-[10.5px]"
              style={{ color: 'var(--text-muted)' }}
            >
              <span className="truncate">
                {activeTrigger?.kind === '#'
                  ? '选择分类池（或直接输入新名称）'
                  : activeTrigger?.kind === '&'
                  ? '选择负责人（输入新姓名自动新增）'
                  : activeTrigger?.kind === '!'
                  ? '选择优先级'
                  : '选择紧急度'}
              </span>
              <span className="whitespace-nowrap shrink-0">↑↓ · Enter</span>
            </div>

            {autocompleteOptions.map((opt, idx) => {
              const active = idx === selectedIdx;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyAutocompleteOption(opt);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left transition-colors"
                  style={
                    active
                      ? { background: 'var(--btn-active-bg)', color: 'var(--btn-active-text)' }
                      : { color: 'var(--text-primary)' }
                  }
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {opt.color && (
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ background: opt.color }}
                      />
                    )}
                    <span className="font-semibold truncate">{opt.label}</span>
                  </div>
                  {opt.sublabel && (
                    <span
                      className="text-[10.5px] truncate max-w-[140px]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {opt.sublabel}
                    </span>
                  )}
                </button>
              );
            })}

            {newCategoryHint && (
              <div
                className="flex items-center gap-1.5 px-2.5 py-1.5 mt-0.5 rounded-lg text-[11px]"
                style={{
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
              >
                <PlusCircle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  提交后自动新建分类 <b>「{newCategoryHint}」</b>
                </span>
              </div>
            )}

            {newAssigneeHint && (
              <div
                className="flex items-center gap-1.5 px-2.5 py-1.5 mt-0.5 rounded-lg text-[11px]"
                style={{
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
              >
                <PlusCircle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  提交后自动新增负责人 <b>「{newAssigneeHint}」</b>
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Syntax Hint Chips OR Live Parsed Preview Capsules */}
      <div className="flex flex-wrap items-center gap-1.5 mt-2">
        {!hasContent ? (
          <>
            <button
              type="button"
              onClick={() => insertToken('#')}
              className="px-2 py-0.5 rounded-full text-[11px] transition-colors hover:opacity-80"
              style={{
                background: 'var(--chip-bg)',
                border: '1px solid var(--chip-border)',
                color: 'var(--chip-text)',
              }}
            >
              #分类
            </button>
            <button
              type="button"
              onClick={() => insertToken('&')}
              className="px-2 py-0.5 rounded-full text-[11px] transition-colors hover:opacity-80"
              style={{
                background: 'var(--chip-bg)',
                border: '1px solid var(--chip-border)',
                color: 'var(--chip-text)',
              }}
            >
              &amp;负责人
            </button>
            <button
              type="button"
              onClick={() => insertToken('!')}
              className="px-2 py-0.5 rounded-full text-[11px] transition-colors hover:opacity-80"
              style={{
                background: 'var(--chip-bg)',
                border: '1px solid var(--chip-border)',
                color: 'var(--chip-text)',
              }}
            >
              !优先级
            </button>
            <button
              type="button"
              onClick={() => insertToken('@')}
              className="px-2 py-0.5 rounded-full text-[11px] transition-colors hover:opacity-80"
              style={{
                background: 'var(--chip-bg)',
                border: '1px solid var(--chip-border)',
                color: 'var(--chip-text)',
              }}
            >
              @紧急度
            </button>
            <button
              type="button"
              onClick={() => insertToken('due-')}
              className="px-2 py-0.5 rounded-full text-[11px] transition-colors hover:opacity-80"
              style={{
                background: 'var(--chip-bg)',
                border: '1px solid var(--chip-border)',
                color: 'var(--chip-text)',
              }}
            >
              due- 选时间
            </button>
          </>
        ) : (
          <>
            {poolPrediction.willCreateName ? (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold"
                style={{
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
              >
                <PlusCircle className="w-3 h-3" />
                <span>将新建分池：{poolPrediction.willCreateName}</span>
              </span>
            ) : (
              poolPrediction.existing && (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium"
                  style={{
                    background: 'var(--chip-bg)',
                    border: '1px solid var(--chip-border)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ background: poolPrediction.existing.color }}
                  />
                  <span>入栏：{poolPrediction.existing.name}</span>
                </span>
              )
            )}
            {parsed.priority && (
              <span
                className="px-2 py-0.5 rounded-full text-[11px] font-semibold"
                style={{
                  background:
                    parsed.priority === 'P0'
                      ? 'var(--prio-p0-bg)'
                      : parsed.priority === 'P1'
                      ? 'var(--prio-p1-bg)'
                      : parsed.priority === 'P2'
                      ? 'var(--prio-p2-bg)'
                      : 'var(--prio-p3-bg)',
                  color:
                    parsed.priority === 'P0'
                      ? 'var(--prio-p0-text)'
                      : parsed.priority === 'P1'
                      ? 'var(--prio-p1-text)'
                      : parsed.priority === 'P2'
                      ? 'var(--prio-p2-text)'
                      : 'var(--prio-p3-text)',
                }}
              >
                !{parsed.priority}
              </span>
            )}
            {parsed.urgency && (
              <span
                className="px-2 py-0.5 rounded-full text-[11px]"
                style={{ background: 'var(--chip-bg)', color: 'var(--chip-text)' }}
              >
                @{parsed.urgency === 'high' ? '高' : parsed.urgency === 'low' ? '低' : '中'}
              </span>
            )}
            {parsed.assignee && (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium"
                style={
                  parsedAssigneeIsNew
                    ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                    : {
                        background: 'var(--chip-bg)',
                        border: '1px solid var(--chip-border)',
                        color: 'var(--text-primary)',
                      }
                }
              >
                <User className="w-3 h-3" />
                <span>
                  {parsedAssigneeIsNew ? `将新增负责人：${parsed.assignee}` : parsed.assignee}
                </span>
              </span>
            )}
            {parsed.tags.map((t) => (
              <span
                key={t}
                className="px-2 py-0.5 rounded-full text-[11px]"
                style={{ background: 'var(--chip-bg)', color: 'var(--chip-text)' }}
              >
                #{t}
              </span>
            ))}
            {parsed.deadlineDisplay && !pickedDeadline && (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono"
                style={{
                  background: parsed.isPastTodayTime
                    ? 'rgba(217, 138, 43, 0.18)'
                    : 'var(--accent-soft)',
                  color: parsed.isPastTodayTime ? 'var(--warning)' : 'var(--accent)',
                }}
              >
                <Calendar className="w-3 h-3" />
                <span>{parsed.deadlineDisplay}</span>
                {parsed.isPastTodayTime && (
                  <>
                    <span className="font-sans">（今日已过）</span>
                    <button
                      type="button"
                      onClick={handleShiftToTomorrow}
                      className="ml-1 px-1.5 py-0.2 rounded-full font-sans font-semibold text-white"
                      style={{ background: 'var(--warning)' }}
                    >
                      顺延至明天
                    </button>
                  </>
                )}
              </span>
            )}
          </>
        )}
      </div>

      {/* Mounted-on-demand `due-` floating calendar picker (viewport-clamped portal) */}
      {calendarOpen && (
        <DueCalendarPopover
          initialIso={pickedDeadline?.iso ?? parsed.deadlineAt}
          anchorRef={inputBoxRef}
          onConfirm={handleCalendarConfirm}
          onCancel={handleCalendarCancel}
        />
      )}
    </div>
  );
};
