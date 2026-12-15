import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Check, Edit3, Eye, Lock, Trash2, Unlock, User, X } from 'lucide-react';
import type { Assignee, Pool, Priority, TaskWithScore, UpdateTaskInput, Urgency } from '../types';
import type { ResolvedAssigneeDisplay } from '../lib/assignee';
import { DEFAULT_ASSIGNEE } from '../lib/assignee';
import { formatDisplayDateTime, parseIsoDate } from '../lib/time';
import { DueCalendarPopover } from './DueCalendarPopover';

interface TaskInlineEditorProps {
  task: TaskWithScore;
  pools: Pool[];
  assignees: Assignee[];
  assigneeDisplay?: ResolvedAssigneeDisplay;
  readOnly?: boolean;
  onSave: (input: UpdateTaskInput) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClose: () => void;
}

/** Lightweight zero-dependency Markdown preview renderer (keeps bundle & WebView2 RAM tiny). */
function renderSimpleMarkdown(md: string): React.ReactNode {
  const lines = md.split('\n');
  return (
    <div className="space-y-1 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1" />;
        if (trimmed.startsWith('### ')) {
          return (
            <div key={i} className="font-semibold text-xs" style={{ color: 'var(--text-primary)' }}>
              {trimmed.slice(4)}
            </div>
          );
        }
        if (trimmed.startsWith('## ') || trimmed.startsWith('# ')) {
          return (
            <div key={i} className="font-bold text-xs" style={{ color: 'var(--text-primary)' }}>
              {trimmed.replace(/^#+\s+/, '')}
            </div>
          );
        }
        if (/^[-*]\s+/.test(trimmed)) {
          return (
            <div key={i} className="flex items-start gap-1.5 pl-1">
              <span className="opacity-60">•</span>
              <span>{renderInlineMd(trimmed.replace(/^[-*]\s+/, ''))}</span>
            </div>
          );
        }
        return <p key={i}>{renderInlineMd(trimmed)}</p>;
      })}
    </div>
  );
}

function renderInlineMd(text: string): React.ReactNode {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1 py-0.2 rounded font-mono text-[11px]"
          style={{ background: 'var(--chip-bg)', color: 'var(--text-primary)' }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} style={{ color: 'var(--text-primary)' }}>
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

/**
 * Mounted-on-demand in-place vertical task editor inside the swimlane (no modal covering adjacent lanes).
 * Supports assignee selection / auto-creation and clean read-only inspection on read-only LAN peer tabs.
 */
export const TaskInlineEditor: React.FC<TaskInlineEditorProps> = ({
  task,
  pools,
  assignees,
  assigneeDisplay,
  readOnly = false,
  onSave,
  onDelete,
  onClose,
}) => {
  const editorRef = useRef<HTMLDivElement>(null);
  const deadlineBtnRef = useRef<HTMLButtonElement>(null);
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [priority, setPriority] = useState<Priority>(task.priority);
  const [urgency, setUrgency] = useState<Urgency>(task.urgency);
  const [poolId, setPoolId] = useState<string>(task.pool_id ?? pools[0]?.id ?? '');
  const [manualPool, setManualPool] = useState<boolean>(task.manual_pool);
  const [tagsRaw, setTagsRaw] = useState(task.tags.join(' '));
  const [assignee, setAssignee] = useState<string>(task.assignee || DEFAULT_ASSIGNEE);
  const [deadlineAt, setDeadlineAt] = useState<string | null>(task.deadline_at);
  const [remindBefore, setRemindBefore] = useState<number>(task.remind_before_minutes);
  const [previewMd, setPreviewMd] = useState(false);
  const [showCal, setShowCal] = useState(false);
  const [saving, setSaving] = useState(false);

  const deadlineDisplay = useMemo(() => {
    const d = parseIsoDate(deadlineAt);
    return d ? formatDisplayDateTime(d) : null;
  }, [deadlineAt]);

  useEffect(() => {
    editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, []);

  const handleSave = async () => {
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      const tags = tagsRaw
        .split(/[\s,，]+/)
        .map((s) => s.trim().replace(/^#/, ''))
        .filter(Boolean);
      const poolChanged = poolId !== (task.pool_id ?? '');
      await onSave({
        id: task.id,
        title: title.trim(),
        description,
        priority,
        urgency,
        tags,
        assignee: assignee.trim() || DEFAULT_ASSIGNEE,
        pool_id: poolId || null,
        manual_pool: poolChanged ? true : manualPool,
        deadline_at: deadlineAt,
        remind_before_minutes: remindBefore,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  if (readOnly) {
    return (
      <div
        ref={editorRef}
        className="mt-2.5 pt-2.5 space-y-2 text-xs relative"
        style={{ borderTop: '1px solid var(--chip-border)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex flex-wrap items-center gap-2 text-[11px]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span className="inline-flex items-center gap-1">
            <User className="w-3 h-3" />
            <span>
              负责人：<b>{assigneeDisplay?.displayLabel ?? (task.assignee || DEFAULT_ASSIGNEE)}</b>
              {assigneeDisplay?.isAliased && (
                <span className="opacity-65">（实际：{assigneeDisplay.actualName}）</span>
              )}
            </span>
          </span>
          {deadlineDisplay && (
            <span className="inline-flex items-center gap-1 font-mono">
              <Calendar className="w-3 h-3" />
              <span>{deadlineDisplay}</span>
            </span>
          )}
        </div>

        <div
          className="min-h-[44px] px-2.5 py-1.5 rounded-lg"
          style={{ background: 'var(--btn-bg)', border: '1px solid var(--chip-border)' }}
        >
          {task.description.trim() ? (
            renderSimpleMarkdown(task.description)
          ) : (
            <span className="text-[11px] opacity-50">暂无备注说明</span>
          )}
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1 rounded-lg text-[11px]"
            style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
          >
            收起
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={editorRef}
      className="mt-2.5 pt-2.5 space-y-2 text-xs relative"
      style={{ borderTop: '1px solid var(--chip-border)' }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Title */}
      <input
        type="text"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="任务标题"
        className="w-full px-2.5 py-1.5 rounded-lg text-xs font-medium outline-none"
        style={{
          background: 'var(--input-bg)',
          border: '1px solid var(--input-border)',
          color: 'var(--text-primary)',
        }}
      />

      {/* Markdown Notes with Edit/Preview toggle */}
      <div>
        <div className="flex items-center justify-between mb-1">
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Markdown 备注
          </span>
          <button
            type="button"
            onClick={() => setPreviewMd((p) => !p)}
            className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded"
            style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
          >
            {previewMd ? <Edit3 className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
            <span>{previewMd ? '编辑' : '预览'}</span>
          </button>
        </div>
        {previewMd ? (
          <div
            className="min-h-[60px] px-2.5 py-1.5 rounded-lg"
            style={{ background: 'var(--btn-bg)', border: '1px solid var(--chip-border)' }}
          >
            {description.trim() ? (
              renderSimpleMarkdown(description)
            ) : (
              <span className="text-[11px] opacity-50">暂无备注</span>
            )}
          </div>
        ) : (
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="支持 Markdown（如 - 列表、**加粗**、`代码`）..."
            className="w-full px-2.5 py-1.5 rounded-lg text-xs outline-none resize-y"
            style={{
              background: 'var(--input-bg)',
              border: '1px solid var(--input-border)',
              color: 'var(--text-primary)',
            }}
          />
        )}
      </div>

      {/* Priority & Urgency Row */}
      <div className="grid grid-cols-2 gap-1.5">
        <div>
          <div className="text-[10px] mb-1" style={{ color: 'var(--text-muted)' }}>
            优先级
          </div>
          <div className="flex gap-1">
            {(['P0', 'P1', 'P2', 'P3'] as Priority[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPriority(p)}
                className="flex-1 py-1 rounded-md text-[11px] font-semibold transition-all"
                style={
                  priority === p
                    ? { background: 'var(--accent)', color: '#fff' }
                    : { background: 'var(--btn-bg)', color: 'var(--text-secondary)' }
                }
              >
                {p}
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="text-[10px] mb-1" style={{ color: 'var(--text-muted)' }}>
            紧急度
          </div>
          <div className="flex gap-1">
            {(
              [
                ['high', '高'],
                ['medium', '中'],
                ['low', '低'],
              ] as [Urgency, string][]
            ).map(([u, label]) => (
              <button
                key={u}
                type="button"
                onClick={() => setUrgency(u)}
                className="flex-1 py-1 rounded-md text-[11px] font-medium transition-all"
                style={
                  urgency === u
                    ? { background: 'var(--accent)', color: '#fff' }
                    : { background: 'var(--btn-bg)', color: 'var(--text-secondary)' }
                }
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Pool & Manual Lock Row */}
      <div className="flex items-center gap-1.5">
        <select
          value={poolId}
          onChange={(e) => {
            setPoolId(e.target.value);
            setManualPool(true);
          }}
          className="flex-1 px-2 py-1 rounded-lg text-xs outline-none cursor-pointer"
          style={{
            background: 'var(--input-bg)',
            border: '1px solid var(--input-border)',
            color: 'var(--text-primary)',
          }}
        >
          {pools.map((p) => (
            <option key={p.id} value={p.id} style={{ background: 'var(--popover-bg)' }}>
              栏位：{p.name}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => setManualPool((m) => !m)}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px]"
          style={{
            background: manualPool ? 'var(--btn-active-bg)' : 'var(--btn-bg)',
            color: manualPool ? 'var(--btn-active-text)' : 'var(--text-secondary)',
          }}
          title={
            manualPool
              ? '已手动锁定池子（不被自动分池覆盖），点击解锁'
              : '自动分池模式（按标签/关键词路由）'
          }
        >
          {manualPool ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
          <span>{manualPool ? '已锁池' : '自动池'}</span>
        </button>
      </div>

      {/* Assignee Selector + Free Input (auto-creates if new) */}
      <div className="space-y-1">
        <div className="flex items-center gap-1.5">
          <div className="flex items-center gap-1 text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
            <User className="w-3 h-3" />
            <span>负责人</span>
          </div>
          <input
            type="text"
            list={`assignees-${task.id}`}
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
            placeholder="默认「自己」，输入新姓名保存后自动新增"
            className="flex-1 px-2 py-1 rounded-lg text-xs outline-none"
            style={{
              background: 'var(--input-bg)',
              border: '1px solid var(--input-border)',
              color: 'var(--text-primary)',
            }}
          />
          <datalist id={`assignees-${task.id}`}>
            {assignees.map((a) => (
              <option key={a.id} value={a.name} />
            ))}
          </datalist>
        </div>
        {assignees.length > 1 && (
          <div className="flex flex-wrap gap-1">
            {assignees.slice(0, 6).map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => setAssignee(a.name)}
                className="px-1.5 py-0.5 rounded-full text-[10px] transition-colors"
                style={
                  assignee === a.name
                    ? { background: 'var(--btn-active-bg)', color: 'var(--btn-active-text)' }
                    : { background: 'var(--btn-bg)', color: 'var(--text-secondary)' }
                }
              >
                {a.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Tags */}
      <input
        type="text"
        value={tagsRaw}
        onChange={(e) => setTagsRaw(e.target.value)}
        placeholder="标签（空格分隔，如 工作 排障）"
        className="w-full px-2.5 py-1 rounded-lg text-xs outline-none"
        style={{
          background: 'var(--input-bg)',
          border: '1px solid var(--input-border)',
          color: 'var(--text-primary)',
        }}
      />

      {/* Deadline + Remind Before */}
      <div className="flex items-center gap-1.5 relative">
        <button
          ref={deadlineBtnRef}
          type="button"
          onClick={() => setShowCal((v) => !v)}
          className="flex-1 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-left text-[11px] font-mono"
          style={{
            background: 'var(--input-bg)',
            border: '1px solid var(--input-border)',
            color: deadlineDisplay ? 'var(--accent)' : 'var(--text-muted)',
          }}
        >
          <Calendar className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{deadlineDisplay ?? '设置截止时间 (YYYY-MM-DD HH:MM:SS)'}</span>
        </button>

        {deadlineAt && (
          <button
            type="button"
            onClick={() => setDeadlineAt(null)}
            className="p-1 rounded-lg"
            style={{ background: 'var(--btn-bg)', color: 'var(--text-muted)' }}
            title="清除截止时间"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}

        <select
          aria-label="提前提醒分钟"
          value={remindBefore}
          onChange={(e) => setRemindBefore(Number(e.target.value))}
          className="px-1.5 py-1 rounded-lg text-[11px] outline-none"
          style={{
            background: 'var(--input-bg)',
            border: '1px solid var(--input-border)',
            color: 'var(--text-secondary)',
          }}
          title="提前提醒时间"
        >
          <option value={0}>不提前</option>
          <option value={10}>提前10m</option>
          <option value={30}>提前30m</option>
          <option value={60}>提前1h</option>
          <option value={120}>提前2h</option>
        </select>

        {showCal && (
          <DueCalendarPopover
            initialIso={deadlineAt}
            anchorRef={deadlineBtnRef}
            onConfirm={(iso) => {
              setDeadlineAt(iso);
              setShowCal(false);
            }}
            onCancel={() => setShowCal(false)}
          />
        )}
      </div>

      {/* Action Buttons */}
      <div className="flex items-center justify-between pt-1">
        <button
          type="button"
          onClick={() => void onDelete(task.id)}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] transition-colors hover:opacity-80"
          style={{ background: 'rgba(217, 78, 65, 0.14)', color: 'var(--danger)' }}
        >
          <Trash2 className="w-3 h-3" />
          <span>删除</span>
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1 rounded-lg text-[11px]"
            style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
          >
            收起
          </button>
          <button
            type="button"
            disabled={saving || !title.trim()}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-[11px] font-semibold text-white disabled:opacity-40"
            style={{ background: 'var(--accent)' }}
          >
            <Check className="w-3 h-3" />
            <span>保存</span>
          </button>
        </div>
      </div>
    </div>
  );
};
