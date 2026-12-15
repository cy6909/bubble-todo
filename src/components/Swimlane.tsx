import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, GripVertical, Plus } from 'lucide-react';
import type {
  Assignee,
  Pool,
  PulseEffectStyle,
  TaskWithScore,
  UpdateTaskInput,
  VisibilityMode,
} from '../types';
import type { ActivePulse } from '../hooks/useCountdownPulse';
import type { AssigneeDisplayContext } from '../lib/assignee';
import { TaskCard } from './TaskCard';

interface SwimlaneProps {
  pool: Pool;
  pools: Pool[];
  assignees: Assignee[];
  assigneeContext: AssigneeDisplayContext;
  hideAssigneePill?: boolean;
  headerBadge?: string;
  headerTooltip?: string;
  emptyHint?: string;
  onlineDot?: boolean | null;
  onHeaderQuickAdd?: () => void;
  onHeaderOpenDetail?: () => void;
  readOnly?: boolean;
  tasks: TaskWithScore[];
  minColumnWidth: number;
  ambientCardWidth: number;
  baseAlpha: number;
  deepHideOpacity: number;
  visibilityMode: VisibilityMode;
  activePulses: Record<string, ActivePulse>;
  pulseEffectStyle: PulseEffectStyle;
  expandedTaskId: string | null;
  draggingTaskId: string | null;
  nowTick: number;
  onToggleExpand: (id: string | null) => void;
  onToggleComplete: (id: string, completed: boolean) => Promise<void>;
  onUpdateTask: (input: UpdateTaskInput) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
  onDropTaskToPool: (taskId: string, targetPoolId: string) => Promise<void>;
  onDragStartTask: (taskId: string) => void;
  onDragEndTask: () => void;
  onResizeAmbientWidth: (nextWidth: number, commit: boolean) => void;
  onResizingStateChange: (resizing: boolean) => void;
  onEnterAmbientSurface: () => void;
  onLeaveAmbientSurface: () => void;
}

export const Swimlane: React.FC<SwimlaneProps> = ({
  pool,
  pools,
  assignees,
  assigneeContext,
  hideAssigneePill = false,
  headerBadge,
  headerTooltip,
  emptyHint,
  onlineDot = null,
  onHeaderQuickAdd,
  onHeaderOpenDetail,
  readOnly = false,
  tasks,
  minColumnWidth,
  ambientCardWidth,
  baseAlpha,
  deepHideOpacity,
  visibilityMode,
  activePulses,
  pulseEffectStyle,
  expandedTaskId,
  draggingTaskId,
  nowTick,
  onToggleExpand,
  onToggleComplete,
  onUpdateTask,
  onDeleteTask,
  onDropTaskToPool,
  onDragStartTask,
  onDragEndTask,
  onResizeAmbientWidth,
  onResizingStateChange,
  onEnterAmbientSurface,
  onLeaveAmbientSurface,
}) => {
  const [isDragOver, setIsDragOver] = useState(false);
  const [isResizingWidth, setIsResizingWidth] = useState(false);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  const isHidden = visibilityMode !== 'active';
  const isDeepHidden = visibilityMode === 'deep-hidden';

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
    };
  }, []);

  // In hidden states, hide empty columns unless the user is currently dragging a task across columns
  if (isHidden && tasks.length === 0 && !draggingTaskId) {
    return null;
  }

  const activeCount = tasks.filter((t) => t.status === 'todo').length;

  // Issue 6: Direct right-edge drag handle to adjust hidden-state card width smoothly
  const startWidthResize = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = ambientCardWidth;
    let latestWidth = startWidth;

    setIsResizingWidth(true);
    onResizingStateChange(true);

    const onMouseMove = (mv: MouseEvent) => {
      latestWidth = Math.round(Math.min(460, Math.max(160, startWidth + (mv.clientX - startX))));
      onResizeAmbientWidth(latestWidth, false);
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      resizeCleanupRef.current = null;
    };

    const onMouseUp = () => {
      cleanup();
      setIsResizingWidth(false);
      onResizingStateChange(false);
      onResizeAmbientWidth(latestWidth, true);
    };

    resizeCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  return (
    <section
      onDragOver={(e) => {
        if (readOnly) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (!isDragOver) setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        if (readOnly) return;
        e.preventDefault();
        setIsDragOver(false);
        const droppedId = e.dataTransfer.getData('text/plain') || draggingTaskId;
        if (droppedId) {
          void onDropTaskToPool(droppedId, pool.id);
        }
      }}
      className={`swimlane-card relative flex flex-col h-full min-h-0 ${
        isHidden ? 'ambient-lane flex-none px-1.5 py-1' : 'active-lane flex-1 p-3'
      }`}
      style={
        {
          '--pool-color': pool.color,
          width: isHidden ? `${ambientCardWidth}px` : undefined,
          minWidth: isHidden ? `${ambientCardWidth}px` : `${minColumnWidth}px`,
          maxWidth: isHidden ? `${ambientCardWidth}px` : undefined,
          outline: isDragOver ? '2px dashed var(--lane-drop-ring)' : '2px solid transparent',
          outlineOffset: '-2px',
        } as React.CSSProperties
      }
    >
      {/* Lane Header (in Hidden Mode, also serves as a smooth desktop drag grip!) */}
      <div
        data-tauri-drag-region={isHidden ? true : undefined}
        onMouseEnter={onEnterAmbientSurface}
        onMouseLeave={onLeaveAmbientSurface}
        className={`flex items-center justify-between mb-2 px-1 transition-all duration-200 ${
          isHidden ? 'w-fit max-w-full px-2.5 py-0.5 rounded-full cursor-move' : ''
        }`}
        style={
          isHidden
            ? {
                background: 'var(--lane-header-ambient-bg)',
                boxShadow: 'var(--lane-header-ambient-shadow)',
                opacity: isDeepHidden ? Math.max(0.18, deepHideOpacity) : Math.max(0.75, baseAlpha),
              }
            : undefined
        }
        title={isHidden ? '按住可拖动悬浮便签位置' : headerTooltip}
      >
        <div className="flex items-center gap-1.5 min-w-0" data-tauri-drag-region={isHidden ? true : undefined}>
          {isHidden && (
            <GripVertical className="w-3 h-3 opacity-45 shrink-0 pointer-events-none" />
          )}
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0 pointer-events-none"
            style={{
              background:
                onlineDot === null
                  ? pool.color
                  : onlineDot
                  ? 'var(--success)'
                  : 'var(--text-muted)',
            }}
          />
          <h2
            data-tauri-drag-region={isHidden ? true : undefined}
            className="text-[13px] font-semibold tracking-tight truncate"
            style={{ color: 'var(--text-primary)' }}
          >
            {pool.name}
          </h2>
          <span
            className="text-xs font-medium pointer-events-none shrink-0"
            style={{ color: 'var(--text-muted)' }}
          >
            ({tasks.length})
          </span>
        </div>

        {!isHidden && (
          <div className="flex items-center gap-1 shrink-0">
            {headerBadge && (
              <span
                className="text-[10px] px-1.5 py-0.5 rounded-full whitespace-nowrap"
                style={{ background: 'var(--chip-bg)', color: 'var(--text-secondary)' }}
              >
                {headerBadge}
              </span>
            )}
            {activeCount > 0 && !headerBadge && (
              <span
                className="text-[10.5px] px-1.5 py-0.5 rounded-full whitespace-nowrap"
                style={{ background: 'var(--btn-bg)', color: 'var(--text-muted)' }}
              >
                {activeCount} 待办
              </span>
            )}
            {onHeaderQuickAdd && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onHeaderQuickAdd();
                }}
                className="p-0.5 rounded-md hover:opacity-100 opacity-75 transition-opacity"
                style={{ background: 'var(--btn-bg)', color: 'var(--accent)' }}
                title={`快速给「${pool.name}」录入待办`}
              >
                <Plus className="w-3 h-3" />
              </button>
            )}
            {onHeaderOpenDetail && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onHeaderOpenDetail();
                }}
                className="p-0.5 rounded-md hover:opacity-100 opacity-75 transition-opacity"
                style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
                title={`进入「${pool.name}」完整多栏看板`}
              >
                <ArrowUpRight className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Cards List */}
      <div className={`flex-1 overflow-y-auto ${isHidden ? 'space-y-2' : 'space-y-2.5'} pr-0.5 pb-2`}>
        {tasks.length === 0 ? (
          <div
            className="h-24 rounded-2xl border border-dashed flex items-center justify-center text-xs px-3 text-center"
            style={{
              borderColor: 'var(--chip-border)',
              color: 'var(--text-muted)',
            }}
          >
            {emptyHint || `拖拽待办到此栏，或用 #${pool.name} 分池`}
          </div>
        ) : (
          tasks.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              pools={pools}
              assignees={assignees}
              assigneeContext={assigneeContext}
              hideAssigneePill={hideAssigneePill}
              readOnly={readOnly}
              poolColor={pool.color}
              baseAlpha={baseAlpha}
              deepHideOpacity={deepHideOpacity}
              visibilityMode={visibilityMode}
              activePulse={activePulses[task.id]}
              pulseEffectStyle={pulseEffectStyle}
              isExpanded={expandedTaskId === task.id}
              nowTick={nowTick}
              onToggleExpand={onToggleExpand}
              onToggleComplete={onToggleComplete}
              onUpdateTask={onUpdateTask}
              onDeleteTask={onDeleteTask}
              onDragStartTask={onDragStartTask}
              onDragEndTask={onDragEndTask}
              onEnterAmbientSurface={onEnterAmbientSurface}
              onLeaveAmbientSurface={onLeaveAmbientSurface}
            />
          ))
        )}
      </div>

      {/* Issue 6: Drag right edge in hidden mode to resize todo block width live */}
      {isHidden && (
        <div
          onMouseDown={startWidthResize}
          onMouseEnter={onEnterAmbientSurface}
          className={`ambient-resize-edge ${isResizingWidth ? 'resizing' : ''}`}
          title={`左右拖动调整隐藏态待办宽度（当前 ${ambientCardWidth}px）`}
        />
      )}
    </section>
  );
};
