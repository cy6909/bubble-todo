import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { EyeOff, GripHorizontal, Plus } from 'lucide-react';
import type {
  AppSettings,
  CreatePoolInput,
  CreateTaskInput,
  Pool,
  PulseEffectStyle,
  TaskWithScore,
  ThemeStyle,
  UpdatePoolInput,
  UpdateTaskInput,
} from './types';
import { api, isTauriRuntime } from './lib/api';
import { rescoreTask, sortTasksByBubble } from './lib/bubble';
import { DEFAULT_REMINDER_PULSE_CONFIG } from './lib/reminderPulse';
import { useIdleAmbient } from './hooks/useIdleAmbient';
import { useCountdownPulse } from './hooks/useCountdownPulse';
import { ResizeHandles } from './components/ResizeHandles';
import { TopBar } from './components/TopBar';
import { QuickCapture } from './components/QuickCapture';
import { Swimlane } from './components/Swimlane';
import { AiSummaryDrawer } from './components/AiSummaryDrawer';
import { SettingsDrawer } from './components/SettingsDrawer';
import { CloseConfirmModal } from './components/CloseConfirmModal';

const DEFAULT_SETTINGS: AppSettings = {
  idle_hide_seconds: 5,
  deep_hide_seconds: 10,
  deep_hide_opacity: 0.24,
  base_opacity: 0.95,
  ambient_card_width: 230,
  snapshot_time: '23:55',
  auto_clean_done: true,
  keep_recent_done_hours: 0,
  theme_style: 'pastel-bubble',
  always_on_top: true,
  global_shortcut: 'Alt+Space',
  min_column_width: 220,
  api_port: 17890,
  close_action: 'ask',
  auto_start: false,
  window_bounds: null,
  reminder_pulse: DEFAULT_REMINDER_PULSE_CONFIG,
};

export function App() {
  const [pools, setPools] = useState<Pool[]>([]);
  const [tasks, setTasks] = useState<TaskWithScore[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);
  const [resizingAmbientWidth, setResizingAmbientWidth] = useState(false);
  const [showAiDrawer, setShowAiDrawer] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showCloseDialog, setShowCloseDialog] = useState(false);
  const [inputLocked, setInputLocked] = useState(false);
  const [topbarPopoverLocked, setTopbarPopoverLocked] = useState(false);
  const [windowFocused, setWindowFocused] = useState(() =>
    typeof document !== 'undefined' ? document.hasFocus() : true
  );
  const [previewEffectOverride, setPreviewEffectOverride] = useState<PulseEffectStyle | null>(null);
  const [seededChar, setSeededChar] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const quickInputRef = useRef<HTMLInputElement>(null);

  // Track real OS window focus via both DOM focus/blur AND native Tauri WindowEvent::Focused
  useEffect(() => {
    const onFocus = () => setWindowFocused(true);
    const onBlur = () => setWindowFocused(false);
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Multi-stage deadline visual pulse scheduler (orbit / breathe)
  const effectivePulseConfig = settings.reminder_pulse ?? DEFAULT_REMINDER_PULSE_CONFIG;
  const { activePulses, liveNowMs, triggerPreviewPulse } = useCountdownPulse(
    tasks,
    effectivePulseConfig
  );
  const activeEffectStyle: PulseEffectStyle =
    previewEffectOverride ?? effectivePulseConfig.effect_style;

  // Locking Active Mode ONLY for explicit active input/drawers while window is focused
  const lockedActive =
    (windowFocused && inputLocked) ||
    (windowFocused && topbarPopoverLocked) ||
    expandedTaskId !== null ||
    showAiDrawer ||
    showSettings ||
    showCloseDialog ||
    searchQuery.trim().length > 0;

  // Locking Ambient surface while dragging cards or resizing hidden card width
  const lockedAmbientSurface = draggingTaskId !== null || resizingAmbientWidth;

  const {
    visibilityMode,
    isHidden,
    isDeepHidden,
    wakeToActive,
    enterAmbientNow,
    enterDeepHiddenNow,
    onEnterAmbientSurface,
    onLeaveAmbientSurface,
  } = useIdleAmbient({
    idleHideSeconds: settings.idle_hide_seconds,
    deepHideSeconds: settings.deep_hide_seconds,
    windowFocused,
    lockedActive,
    lockedAmbientSurface,
  });

  // Apply dual theme & surface opacity strictly via CSS Variables on <html>
  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme_style;
    const surfaceAlpha =
      settings.base_opacity >= 0.99
        ? '1'
        : Math.max(0.45, Math.min(0.96, settings.base_opacity)).toFixed(2);
    document.documentElement.style.setProperty('--surface-alpha', surfaceAlpha);
  }, [settings.base_opacity, settings.theme_style]);

  // Engage native Windows WebView2 Low Memory Target Level in Hidden / Deep-Hidden states
  useEffect(() => {
    void api.setLowMemoryMode(isHidden);
  }, [isHidden]);

  // When in hidden states, starting to type wakes Active Mode & feeds the first key into QuickCapture
  useEffect(() => {
    if (!isHidden) return;
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key.length === 1) {
        e.preventDefault();
        wakeToActive();
        setSeededChar(e.key);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [isHidden, wakeToActive]);

  const refreshBoard = useCallback(async () => {
    try {
      const state = await api.getBoardState();
      setPools(state.pools);
      setTasks(state.tasks);
      setSettings({
        ...DEFAULT_SETTINGS,
        ...state.settings,
        reminder_pulse: {
          ...DEFAULT_REMINDER_PULSE_CONFIG,
          ...(state.settings.reminder_pulse ?? {}),
        },
      });
      setNowTick(Date.now());
      setErrorBanner(null);
    } catch (e) {
      setErrorBanner(`无法连接本地核心服务：${String(e)}`);
    }
  }, []);

  // Initial load + Tauri backend event listeners with strict unlisten cleanup + 60ms coalescing
  useEffect(() => {
    void refreshBoard();

    let disposed = false;
    let coalesceTimer: number | null = null;
    const unlisteners: Array<() => void> = [];

    const scheduleRefresh = () => {
      if (coalesceTimer !== null) return;
      coalesceTimer = window.setTimeout(() => {
        coalesceTimer = null;
        if (!disposed) void refreshBoard();
      }, 60);
    };

    if (isTauriRuntime()) {
      void (async () => {
        const { listen } = await import('@tauri-apps/api/event');
        const u1 = await listen('board-updated', scheduleRefresh);
        const u2 = await listen('quick-wake', () => {
          setWindowFocused(true);
          wakeToActive();
          requestAnimationFrame(() => {
            quickInputRef.current?.focus();
          });
        });
        const u3 = await listen('score-tick', () => {
          const now = new Date();
          setNowTick(now.getTime());
          setTasks((prev) => sortTasksByBubble(prev.map((t) => rescoreTask(t, now))));
        });
        const u4 = await listen<{ focused: boolean }>('window-focus-changed', (ev) => {
          setWindowFocused(Boolean(ev.payload?.focused));
        });
        const u5 = await listen('request-close-dialog', () => {
          setWindowFocused(true);
          wakeToActive();
          setShowCloseDialog(true);
        });
        const u6 = await listen('open-settings', () => {
          setWindowFocused(true);
          wakeToActive();
          setShowSettings(true);
        });
        const u7 = await listen('enter-ambient', () => {
          enterAmbientNow();
        });

        if (disposed) {
          u1();
          u2();
          u3();
          u4();
          u5();
          u6();
          u7();
        } else {
          unlisteners.push(u1, u2, u3, u4, u5, u6, u7);
        }
      })();
    }

    return () => {
      disposed = true;
      if (coalesceTimer !== null) {
        window.clearTimeout(coalesceTimer);
        coalesceTimer = null;
      }
      for (const fn of unlisteners) fn();
    };
  }, [enterAmbientNow, refreshBoard, wakeToActive]);

  // Handlers
  const handleCreateTask = useCallback(
    async (input: CreateTaskInput) => {
      await api.createTask(input);
      await refreshBoard();
    },
    [refreshBoard]
  );

  const handleUpdateTask = useCallback(
    async (input: UpdateTaskInput) => {
      await api.updateTask(input);
      await refreshBoard();
    },
    [refreshBoard]
  );

  const handleToggleComplete = useCallback(
    async (id: string, completed: boolean) => {
      await api.completeTask(id, completed);
      if (completed && expandedTaskId === id) {
        setExpandedTaskId(null);
      }
      await refreshBoard();
    },
    [expandedTaskId, refreshBoard]
  );

  const handleDeleteTask = useCallback(
    async (id: string) => {
      await api.deleteTask(id);
      if (expandedTaskId === id) setExpandedTaskId(null);
      await refreshBoard();
    },
    [expandedTaskId, refreshBoard]
  );

  const handleDropTaskToPool = useCallback(
    async (taskId: string, targetPoolId: string) => {
      setDraggingTaskId(null);
      const target = tasks.find((t) => t.id === taskId);
      if (!target || target.pool_id === targetPoolId) return;
      await api.updateTask({
        id: taskId,
        pool_id: targetPoolId,
        manual_pool: true,
      });
      await refreshBoard();
    },
    [refreshBoard, tasks]
  );

  const handleTogglePin = useCallback(async () => {
    const next = !settings.always_on_top;
    setSettings((s) => ({ ...s, always_on_top: next }));
    try {
      const updated = await api.setAlwaysOnTop(next);
      setSettings(updated);
    } catch {
      // ignore outside tauri
    }
  }, [settings.always_on_top]);

  const handleOpacityChange = useCallback(async (alpha: number) => {
    setSettings((s) => ({ ...s, base_opacity: alpha }));
    try {
      await api.updateSettings({ base_opacity: alpha });
    } catch {
      // ignore
    }
  }, []);

  const handleToggleTheme = useCallback(async (next: ThemeStyle) => {
    setSettings((s) => ({ ...s, theme_style: next }));
    try {
      await api.updateSettings({ theme_style: next });
    } catch {
      // ignore
    }
  }, []);

  const handleResizeAmbientWidth = useCallback((nextWidth: number, commit: boolean) => {
    setSettings((s) => ({ ...s, ambient_card_width: nextWidth }));
    if (commit) {
      void api.updateSettings({ ambient_card_width: nextWidth }).catch(() => {});
    }
  }, []);

  const handleSaveSettings = useCallback(async (patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    try {
      const updated = await api.updateSettings(patch);
      setSettings(updated);
    } catch {
      // ignore
    }
  }, []);

  const handleCreatePool = useCallback(
    async (input: CreatePoolInput) => {
      await api.createPool(input);
      await refreshBoard();
    },
    [refreshBoard]
  );

  const handleUpdatePool = useCallback(
    async (input: UpdatePoolInput) => {
      await api.updatePool(input);
      await refreshBoard();
    },
    [refreshBoard]
  );

  const handleDeletePool = useCallback(
    async (id: string) => {
      await api.deletePool(id);
      await refreshBoard();
    },
    [refreshBoard]
  );

  const handleSeedDemo = useCallback(async () => {
    await api.seedDemoTasks();
    await refreshBoard();
  }, [refreshBoard]);

  const handlePreviewPulse = useCallback(
    (style: PulseEffectStyle) => {
      setPreviewEffectOverride(style);
      setShowSettings(false);
      window.setTimeout(() => {
        triggerPreviewPulse('stage2');
      }, 120);
      window.setTimeout(() => {
        setPreviewEffectOverride(null);
      }, 3200);
    },
    [triggerPreviewPulse]
  );

  const handleWakeAndFocus = useCallback(() => {
    setWindowFocused(true);
    wakeToActive();
    requestAnimationFrame(() => {
      quickInputRef.current?.focus();
    });
  }, [wakeToActive]);

  const handleRequestClose = useCallback(() => {
    if (settings.close_action === 'tray') {
      void api.hideToTray();
    } else if (settings.close_action === 'quit') {
      void api.exitApp();
    } else {
      setWindowFocused(true);
      wakeToActive();
      setShowCloseDialog(true);
    }
  }, [settings.close_action, wakeToActive]);

  const handleConfirmClose = useCallback(
    async (action: 'tray' | 'quit', remember: boolean) => {
      setShowCloseDialog(false);
      if (remember) {
        try {
          const updated = await api.updateSettings({ close_action: action });
          setSettings(updated);
        } catch {
          setSettings((s) => ({ ...s, close_action: action }));
        }
      }
      if (action === 'quit') {
        await api.exitApp();
      } else {
        await api.hideToTray();
      }
    },
    []
  );

  const effectiveNowTick = Math.max(nowTick, liveNowMs);

  // Filter & group tasks per horizontal swimlane
  const tasksByPool = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? tasks.filter(
          (t) =>
            t.title.toLowerCase().includes(q) ||
            t.description.toLowerCase().includes(q) ||
            t.tags.some((tag) => tag.toLowerCase().includes(q))
        )
      : tasks;

    const map = new Map<string, TaskWithScore[]>();
    for (const p of pools) map.set(p.id, []);
    const fallbackId = pools.find((p) => p.id === 'inbox')?.id ?? pools[0]?.id;

    for (const t of filtered) {
      const pid = t.pool_id && map.has(t.pool_id) ? t.pool_id : fallbackId;
      if (pid) {
        map.get(pid)?.push(t);
      }
    }
    return map;
  }, [pools, searchQuery, tasks]);

  return (
    <div
      data-visibility={visibilityMode}
      className={`w-full h-full flex flex-col p-3 gap-2.5 select-none ${
        isHidden ? 'ambient-mode' : ''
      } ${isDeepHidden ? 'deep-hidden-mode' : ''}`}
    >
      <ResizeHandles />

      {/* Floating Top Bar + Quick Capture Shell (only visible in Active Mode) */}
      <motion.header
        initial={false}
        animate={
          isHidden
            ? { opacity: 0, y: -12, height: 0, marginBottom: -10 }
            : { opacity: 1, y: 0, height: 'auto', marginBottom: 0 }
        }
        transition={{ duration: 0.22, ease: 'easeOut' }}
        className={`glass-shell shrink-0 relative z-30 ${
          isHidden ? 'pointer-events-none overflow-hidden' : 'overflow-visible'
        }`}
      >
        <TopBar
          settings={settings}
          windowFocused={windowFocused}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onTogglePin={() => void handleTogglePin()}
          onOpacityChange={(a) => void handleOpacityChange(a)}
          onToggleTheme={(t) => void handleToggleTheme(t)}
          onOpenAiDrawer={() => setShowAiDrawer(true)}
          onOpenSettings={() => setShowSettings(true)}
          onPreviewAmbient={enterAmbientNow}
          onRequestClose={handleRequestClose}
          onLockPopover={setTopbarPopoverLocked}
        />
        <QuickCapture
          inputRef={quickInputRef}
          pools={pools}
          windowFocused={windowFocused}
          seededChar={seededChar}
          onConsumedSeededChar={() => setSeededChar(null)}
          onCreateTask={handleCreateTask}
          onInteractionLock={setInputLocked}
        />
      </motion.header>

      {/* Always-present compact floating entry & drag pill in Hidden / Deep-Hidden states */}
      {isHidden && (
        <div
          onMouseEnter={onEnterAmbientSurface}
          onMouseLeave={onLeaveAmbientSurface}
          className="flex items-center gap-1.5 w-fit shrink-0 transition-opacity duration-200"
          style={{
            opacity: isDeepHidden ? Math.max(0.24, settings.deep_hide_opacity) : 0.96,
          }}
        >
          <div
            data-tauri-drag-region
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium cursor-move"
            style={{
              background: 'var(--lane-header-ambient-bg)',
              boxShadow: 'var(--lane-header-ambient-shadow)',
              border: '1px solid var(--chip-border)',
              color: 'var(--text-primary)',
            }}
            title="按住拖动隐藏态便签位置"
          >
            <GripHorizontal className="w-3.5 h-3.5 opacity-55 pointer-events-none" />
            <button
              type="button"
              onClick={handleWakeAndFocus}
              className="inline-flex items-center gap-1 font-semibold hover:opacity-80"
              style={{ color: 'var(--accent)' }}
              title="展开并输入待办（快捷键 Alt+Space，或直接键盘输入）"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>
                {tasks.length === 0
                  ? '暂无待办 · 点击录入 (Alt+Space)'
                  : '录入待办'}
              </span>
            </button>
            {!isDeepHidden && (
              <button
                type="button"
                onClick={enterDeepHiddenNow}
                className="ml-1 pl-1.5 inline-flex items-center opacity-55 hover:opacity-100"
                style={{
                  borderLeft: '1px solid var(--chip-border)',
                  color: 'var(--text-secondary)',
                }}
                title="立即进入深度隐藏态（更淡静默，鼠标划过即恢复）"
              >
                <EyeOff className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {errorBanner && !isHidden && (
        <div
          className="px-3 py-1.5 rounded-xl text-xs font-medium shrink-0"
          style={{ background: 'rgba(217, 78, 65, 0.16)', color: 'var(--danger)' }}
        >
          {errorBanner}
        </div>
      )}

      {/* Horizontal Multi-Column Swimlanes */}
      <main className="flex-1 min-h-0 flex gap-3 overflow-x-auto overflow-y-hidden pb-0.5">
        {pools.map((pool) => (
          <Swimlane
            key={pool.id}
            pool={pool}
            pools={pools}
            tasks={tasksByPool.get(pool.id) ?? []}
            minColumnWidth={settings.min_column_width}
            ambientCardWidth={settings.ambient_card_width}
            baseAlpha={settings.base_opacity}
            deepHideOpacity={settings.deep_hide_opacity}
            visibilityMode={visibilityMode}
            activePulses={activePulses}
            pulseEffectStyle={activeEffectStyle}
            expandedTaskId={expandedTaskId}
            draggingTaskId={draggingTaskId}
            nowTick={effectiveNowTick}
            onToggleExpand={setExpandedTaskId}
            onToggleComplete={handleToggleComplete}
            onUpdateTask={handleUpdateTask}
            onDeleteTask={handleDeleteTask}
            onDropTaskToPool={handleDropTaskToPool}
            onDragStartTask={setDraggingTaskId}
            onDragEndTask={() => setDraggingTaskId(null)}
            onResizeAmbientWidth={handleResizeAmbientWidth}
            onResizingStateChange={setResizingAmbientWidth}
            onEnterAmbientSurface={onEnterAmbientSurface}
            onLeaveAmbientSurface={onLeaveAmbientSurface}
          />
        ))}
      </main>

      {/* Mounted-on-demand Drawers */}
      {showAiDrawer && (
        <AiSummaryDrawer
          onClose={() => setShowAiDrawer(false)}
          onRefreshBoard={refreshBoard}
        />
      )}

      {showSettings && (
        <SettingsDrawer
          settings={settings}
          pools={pools}
          onSaveSettings={handleSaveSettings}
          onCreatePool={handleCreatePool}
          onUpdatePool={handleUpdatePool}
          onDeletePool={handleDeletePool}
          onSeedDemo={handleSeedDemo}
          onPreviewPulse={handlePreviewPulse}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showCloseDialog && (
        <CloseConfirmModal
          onChoose={handleConfirmClose}
          onCancel={() => setShowCloseDialog(false)}
        />
      )}
    </div>
  );
}

export default App;
