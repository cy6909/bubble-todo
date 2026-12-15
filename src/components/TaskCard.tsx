import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Edit3, Hourglass, Lock, User } from 'lucide-react';
import type {
  Assignee,
  Pool,
  PulseEffectStyle,
  TaskWithScore,
  UpdateTaskInput,
  VisibilityMode,
} from '../types';
import type { ActivePulse } from '../hooks/useCountdownPulse';
import { computeRenderedOpacity } from '../lib/bubble';
import { formatDeadlineBadge } from '../lib/time';
import { resolveAssigneeDisplay, type AssigneeDisplayContext } from '../lib/assignee';
import { TaskInlineEditor } from './TaskInlineEditor';

interface TaskCardProps {
  task: TaskWithScore;
  pools: Pool[];
  assignees: Assignee[];
  assigneeContext: AssigneeDisplayContext;
  readOnly?: boolean;
  poolColor: string;
  baseAlpha: number;
  deepHideOpacity: number;
  visibilityMode: VisibilityMode;
  activePulse?: ActivePulse;
  pulseEffectStyle: PulseEffectStyle;
  isExpanded: boolean;
  nowTick: number;
  onToggleExpand: (id: string | null) => void;
  onToggleComplete: (id: string, completed: boolean) => Promise<void>;
  onUpdateTask: (input: UpdateTaskInput) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
  onDragStartTask: (taskId: string) => void;
  onDragEndTask: () => void;
  onEnterAmbientSurface: () => void;
  onLeaveAmbientSurface: () => void;
}

export const TaskCard: React.FC<TaskCardProps> = React.memo(
  ({
    task,
    pools,
    assignees,
    assigneeContext,
    readOnly = false,
    poolColor,
    baseAlpha,
    deepHideOpacity,
    visibilityMode,
    activePulse,
    pulseEffectStyle,
    isExpanded,
    nowTick,
    onToggleExpand,
    onToggleComplete,
    onUpdateTask,
    onDeleteTask,
    onDragStartTask,
    onDragEndTask,
    onEnterAmbientSurface,
    onLeaveAmbientSurface,
  }) => {
    const [isHovered, setIsHovered] = useState(false);

    const isHidden = visibilityMode !== 'active';
    const isDone = task.status === 'done';
    const baseRenderedOpacity = computeRenderedOpacity(
      task.card_opacity,
      task.tier,
      baseAlpha,
      isHovered,
      isExpanded,
      visibilityMode,
      deepHideOpacity
    );
    // During a brief ~2.8s countdown reminder pulse in deep-hidden mode, softly lift ONLY this card
    // so the user notices the calm rim glow with peripheral vision without waking the full UI.
    const renderedOpacity =
      activePulse && visibilityMode === 'deep-hidden' && !isHovered
        ? Math.max(baseRenderedOpacity, 0.78)
        : baseRenderedOpacity;

    const deadlineBadge = useMemo(
      () => formatDeadlineBadge(task.deadline_at, new Date(nowTick)),
      [task.deadline_at, nowTick]
    );

    const assigneeInfo = useMemo(
      () => resolveAssigneeDisplay(task.assignee, assigneeContext),
      [assigneeContext, task.assignee]
    );

    const assigneeColor = useMemo(() => {
      const found = assignees.find(
        (a) => a.name.toLowerCase() === assigneeInfo.actualName.toLowerCase()
      );
      return found?.color ?? '#6CA6DF';
    }, [assigneeInfo.actualName, assignees]);

    const showAssigneePill =
      assigneeContext.isPeerTab || !assigneeInfo.isLocalSelf || assigneeInfo.isAliased || !isHidden;

    const priorityStyle =
      task.priority === 'P0'
        ? { background: 'var(--prio-p0-bg)', color: 'var(--prio-p0-text)' }
        : task.priority === 'P1'
        ? { background: 'var(--prio-p1-bg)', color: 'var(--prio-p1-text)' }
        : task.priority === 'P2'
        ? { background: 'var(--prio-p2-bg)', color: 'var(--prio-p2-text)' }
        : { background: 'var(--prio-p3-bg)', color: 'var(--prio-p3-text)' };

    const urgencyLabel =
      task.urgency === 'high' ? '@高' : task.urgency === 'low' ? '@低' : '@中';

    const firstNoteLine = useMemo(() => {
      if (!task.description || isDone || isExpanded) return null;
      const line = task.description
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.length > 0);
      return line ? line.replace(/^[-*#>\s]+/, '') : null;
    }, [isDone, isExpanded, task.description]);

    return (
      <motion.div
        layout={isHidden ? false : 'position'}
        transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.8 }}
      >
        <div
          data-tier={task.tier}
          draggable={!isExpanded && !readOnly}
          onDragStart={(e) => {
            if (readOnly) {
              e.preventDefault();
              return;
            }
            if (e.dataTransfer) {
              e.dataTransfer.setData('text/plain', task.id);
              e.dataTransfer.effectAllowed = 'move';
            }
            onDragStartTask(task.id);
          }}
          onDragEnd={onDragEndTask}
          onMouseEnter={() => {
            setIsHovered(true);
            onEnterAmbientSurface();
          }}
          onMouseLeave={() => {
            setIsHovered(false);
            onLeaveAmbientSurface();
          }}
          onClick={() => {
            // In Active Mode, single click expands inline editor;
            // In Hidden Mode (Issue 4), single click does NOT abruptly pop open Active Mode so dragging/checking stays smooth!
            // Users can double-click or click the subtle hover edit icon to edit.
            if (!isHidden && !isExpanded) {
              onToggleExpand(task.id);
            }
          }}
          onDoubleClick={() => {
            if (!isExpanded) onToggleExpand(task.id);
          }}
          className={`bubble-card cursor-pointer relative ${
            isHidden ? 'px-2.5 py-2' : 'px-3 py-2.5'
          } ${task.tier === 'critical' && !isDone ? 'bubble-critical-breathe' : ''} ${
            isHidden && isHovered ? 'ambient-pointed' : ''
          }`}
          style={
            {
              '--pool-color': poolColor,
              opacity: renderedOpacity,
            } as React.CSSProperties
          }
        >
          {/* Mounted-on-demand brief (~2.8s) non-intrusive deadline pulse overlay */}
          {activePulse && !isDone && (
            <span
              key={activePulse.seq}
              aria-hidden="true"
              data-pulse-stage={activePulse.stage}
              className={`pulse-overlay pulse-${pulseEffectStyle}`}
            />
          )}
        {/* Row 1: Checkbox + Title + (Hidden-mode hover edit shortcut) */}
        <div className="flex items-start gap-2">
          <button
            type="button"
            disabled={readOnly}
            aria-label={isDone ? '撤销完成' : '标记完成'}
            onClick={(e) => {
              e.stopPropagation();
              if (readOnly) return;
              void onToggleComplete(task.id, !isDone);
            }}
            className={`mt-0.5 w-4 h-4 rounded-[5px] flex items-center justify-center shrink-0 transition-all ${
              readOnly ? 'cursor-default opacity-75' : ''
            }`}
            style={
              isDone
                ? {
                    background: 'var(--checkbox-checked-bg)',
                    border: '1px solid var(--checkbox-checked-bg)',
                    color: '#fff',
                  }
                : {
                    border: `1.5px solid ${
                      task.tier === 'critical' ? 'var(--accent)' : 'var(--checkbox-border)'
                    }`,
                    background: 'transparent',
                  }
            }
          >
            {isDone && <Check className="w-3 h-3 stroke-[3]" />}
          </button>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5">
              <span
                className={`${isHidden ? 'text-[13px]' : 'text-[13.5px]'} leading-snug font-medium break-words ${
                  isDone ? 'line-through' : ''
                }`}
                style={{ color: isDone ? 'var(--text-muted)' : 'var(--text-primary)' }}
              >
                {task.title}
              </span>
              {task.manual_pool && !isHidden && (
                <span
                  className="shrink-0 opacity-45"
                  title="已手动锁定所在栏位"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <Lock className="w-2.5 h-2.5" />
                </span>
              )}
            </div>

            {/* Subtle 1-line note preview on high/critical cards */}
            {firstNoteLine && (task.tier === 'critical' || task.tier === 'high') && (
              <p
                className="text-[11px] mt-0.5 truncate"
                style={{ color: 'var(--text-secondary)' }}
              >
                · {firstNoteLine}
              </p>
            )}
          </div>

          {isHidden && isHovered && !isExpanded && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleExpand(task.id);
              }}
              className="p-1 rounded-md shrink-0 transition-colors"
              style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
              title="编辑待办"
            >
              <Edit3 className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* Row 2: Priority/Urgency/Tags Pills + Countdown Badge */}
        <div className={`flex items-center justify-between gap-1.5 ${isHidden ? 'mt-1.5' : 'mt-2'} pl-6`}>
          <div className="flex flex-wrap items-center gap-1 min-w-0">
            {isDone ? (
              <span
                className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[10.5px] font-medium"
                style={{ background: 'var(--chip-bg)', color: 'var(--text-muted)' }}
              >
                ✓ 已完成
              </span>
            ) : (
              <>
                <span
                  className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[10.5px] font-semibold whitespace-nowrap shrink-0"
                  style={priorityStyle}
                >
                  !{task.priority} {urgencyLabel}
                </span>
                {showAssigneePill && (
                  <span
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10.5px] font-medium max-w-[105px] truncate"
                    title={assigneeInfo.tooltip}
                    style={
                      assigneeInfo.isAssignedToMe
                        ? {
                            background: 'var(--accent-soft)',
                            color: 'var(--accent)',
                            border: '1px solid var(--accent)',
                          }
                        : !assigneeInfo.isLocalSelf || assigneeContext.isPeerTab
                        ? {
                            background: `color-mix(in srgb, ${assigneeColor} 16%, transparent)`,
                            color: 'var(--text-primary)',
                            border: `1px solid color-mix(in srgb, ${assigneeColor} 35%, transparent)`,
                          }
                        : {
                            background: 'var(--chip-bg)',
                            color: 'var(--text-muted)',
                          }
                    }
                  >
                    <User className="w-2.5 h-2.5 shrink-0 opacity-80" />
                    <span className="truncate">{assigneeInfo.displayLabel}</span>
                  </span>
                )}
                {task.tags.slice(0, isHidden ? 1 : 2).map((tag) => (
                  <span
                    key={tag}
                    className="px-1.5 py-0.5 rounded-full text-[10.5px] truncate max-w-[78px]"
                    style={{ background: 'var(--chip-bg)', color: 'var(--chip-text)' }}
                  >
                    #{tag}
                  </span>
                ))}
              </>
            )}
          </div>

          {!isDone && deadlineBadge && (
            <span
              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0"
              style={
                deadlineBadge.overdue
                  ? { background: 'rgba(217, 78, 65, 0.18)', color: 'var(--danger)' }
                  : deadlineBadge.urgent
                  ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                  : { background: 'var(--chip-bg)', color: 'var(--text-secondary)' }
              }
            >
              {(deadlineBadge.urgent || deadlineBadge.overdue) && (
                <Hourglass className="w-2.5 h-2.5" />
              )}
              <span>{deadlineBadge.text}</span>
            </span>
          )}
        </div>

        {/* Mounted-on-demand Inline Editor */}
        {isExpanded && (
          <TaskInlineEditor
            task={task}
            pools={pools}
            assignees={assignees}
            assigneeDisplay={assigneeInfo}
            readOnly={readOnly}
            onSave={onUpdateTask}
            onDelete={onDeleteTask}
            onClose={() => onToggleExpand(null)}
          />
        )}
        </div>
      </motion.div>
    );
  }
);

TaskCard.displayName = 'TaskCard';
