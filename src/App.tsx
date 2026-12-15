import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { EyeOff, GripHorizontal, Plus, User } from 'lucide-react';
import type {
  AppSettings,
  Assignee,
  CreatePoolInput,
  CreateTaskInput,
  LanSettings,
  PeerBoardResponse,
  Pool,
  PulseEffectStyle,
  TaskWithScore,
  ThemeStyle,
  UpdatePoolInput,
  UpdateTaskInput,
} from './types';
import { api, isTauriRuntime } from './lib/api';
import { rescoreTask, sortTasksByBubble } from './lib/bubble';
import {
  DEFAULT_ASSIGNEE,
  resolveAssigneeDisplay,
  type AssigneeDisplayContext,
} from './lib/assignee';
import { DEFAULT_REMINDER_PULSE_CONFIG } from './lib/reminderPulse';
import { useIdleAmbient } from './hooks/useIdleAmbient';
import { useCountdownPulse } from './hooks/useCountdownPulse';
import { ResizeHandles } from './components/ResizeHandles';
import { TopBar } from './components/TopBar';
import { WorkspaceTabs, type PeerConnectionMeta } from './components/WorkspaceTabs';
import { QuickCapture } from './components/QuickCapture';
import { Swimlane } from './components/Swimlane';
import { AiSummaryDrawer } from './components/AiSummaryDrawer';
import { SettingsDrawer } from './components/SettingsDrawer';
import { LanPeersDrawer } from './components/LanPeersDrawer';
import { CloseConfirmModal } from './components/CloseConfirmModal';

const DEFAULT_LAN_SETTINGS: LanSettings = {
  enabled: true,
  node_id: '',
  display_name: '我',
  lan_port: 17892,
  discovery_port: 17893,
  pair_code: '',
  allow_write: false,
  peers: [],
};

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
  assignee_display_mode: 'alias',
  assignee_aliases: {},
  lan: DEFAULT_LAN_SETTINGS,
  window_bounds: null,
  reminder_pulse: DEFAULT_REMINDER_PULSE_CONFIG,
};

export function App() {
  const [pools, setPools] = useState<Pool[]>([]);
  const [tasks, setTasks] = useState<TaskWithScore[]>([]);
  const [assignees, setAssignees] = useState<Assignee[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);

  // Multi-tab LAN workspace state
  const [activeTabId, setActiveTabId] = useState<string>('local');
  const [peerBoards, setPeerBoards] = useState<Record<string, PeerBoardResponse>>({});
  const [peerMetaMap, setPeerMetaMap] = useState<Record<string, PeerConnectionMeta>>({});
  const [assigneeFilter, setAssigneeFilter] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);
  const [resizingAmbientWidth, setResizingAmbientWidth] = useState(false);
  const [showAiDrawer, setShowAiDrawer] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showLanDrawer, setShowLanDrawer] = useState(false);
  const [lanFocusPeerId, setLanFocusPeerId] = useState<string | null>(null);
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

  // Resolve currently active LAN peer tab (null when on local "我的待办")
  const activePeer = useMemo(() => {
    if (activeTabId === 'local') return null;
    return (settings.lan.peers ?? []).find((p) => p.id === activeTabId) ?? null;
  }, [activeTabId, settings.lan.peers]);

  // If the active peer was removed, cleanly fall back to local tab
  useEffect(() => {
    if (activeTabId !== 'local' && !activePeer) {
      setActiveTabId('local');
      setExpandedTaskId(null);
      setAssigneeFilter(null);
    }
  }, [activePeer, activeTabId]);

  const activePeerBoard = activePeer ? peerBoards[activePeer.id] ?? null : null;
  const activePeerMeta = activePeer ? peerMetaMap[activePeer.id] : undefined;
  const isPeerTab = activePeer !== null;
  const isPeerReadOnly = isPeerTab && !(activePeerBoard?.allow_write ?? activePeerMeta?.allowWrite ?? false);

  const displayedPools = isPeerTab ? activePeerBoard?.pools ?? [] : pools;
  const displayedTasks = isPeerTab ? activePeerBoard?.tasks ?? [] : tasks;
  const displayedAssignees = isPeerTab ? activePeerBoard?.assignees ?? [] : assignees;

  // Build perspective-aware AssigneeDisplayContext (local display aliases NEVER mutate stored data)
  const assigneeContext = useMemo<AssigneeDisplayContext>(() => {
    if (activePeer) {
      return {
        isPeerTab: true,
        peerSelfAlias:
          activePeer.self_display_alias ||
          activePeer.name ||
          activePeer.peer_display_name ||
          activePeer.host,
        peerAliases: activePeer.assignee_aliases ?? {},
        globalAliases: settings.assignee_aliases ?? {},
        displayMode: activePeer.assignee_display_mode ?? 'alias',
        myLanDisplayName: settings.lan.display_name,
      };
    }
    return {
      isPeerTab: false,
      globalAliases: settings.assignee_aliases ?? {},
      displayMode: settings.assignee_display_mode ?? 'alias',
      myLanDisplayName: settings.lan.display_name,
    };
  }, [activePeer, settings.assignee_aliases, settings.assignee_display_mode, settings.lan.display_name]);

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

  // Multi-stage deadline visual pulse scheduler (orbit / breathe) on displayed tasks
  const effectivePulseConfig = settings.reminder_pulse ?? DEFAULT_REMINDER_PULSE_CONFIG;
  const { activePulses, liveNowMs, triggerPreviewPulse } = useCountdownPulse(
    displayedTasks,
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
    showLanDrawer ||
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
    if (!isHidden || isPeerReadOnly) return;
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
  }, [isHidden, isPeerReadOnly, wakeToActive]);

  const refreshBoard = useCallback(async () => {
    try {
      const state = await api.getBoardState();
      setPools(state.pools);
      setTasks(state.tasks);
      setAssignees(state.assignees ?? []);
      setSettings({
        ...DEFAULT_SETTINGS,
        ...state.settings,
        lan: {
          ...DEFAULT_LAN_SETTINGS,
          ...(state.settings.lan ?? {}),
        },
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

  const refreshPeerBoard = useCallback(async (peer: NonNullable<typeof activePeer>) => {
    setPeerMetaMap((prev) => ({
      ...prev,
      [peer.id]: {
        online: prev[peer.id]?.online ?? false,
        allowWrite: prev[peer.id]?.allowWrite ?? false,
        loading: true,
        error: prev[peer.id]?.error ?? null,
      },
    }));
    try {
      const board = await api.fetchLanPeerBoard(peer.host, peer.port, peer.pair_code);
      setPeerBoards((prev) => ({ ...prev, [peer.id]: board }));
      setPeerMetaMap((prev) => ({
        ...prev,
        [peer.id]: {
          online: true,
          allowWrite: board.allow_write,
          loading: false,
          error: null,
        },
      }));
      setNowTick(Date.now());
    } catch (e) {
      setPeerMetaMap((prev) => ({
        ...prev,
        [peer.id]: {
          online: false,
          allowWrite: false,
          loading: false,
          error: String(e),
        },
      }));
    }
  }, []);

  // Poll active LAN colleague tab smoothly (3.5s) ONLY while viewing it & not deep-hidden
  useEffect(() => {
    if (!activePeer) return;
    void refreshPeerBoard(activePeer);
    if (isDeepHidden) return;
    const timer = window.setInterval(() => {
      void refreshPeerBoard(activePeer);
    }, 3500);
    return () => window.clearInterval(timer);
  }, [activePeer, isDeepHidden, refreshPeerBoard]);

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

  // CRUD Handlers (seamlessly routed to local board OR writable LAN colleague tab)
  const handleCreateTask = useCallback(
    async (input: CreateTaskInput) => {
      if (activePeer) {
        await api.createLanPeerTask(activePeer.host, activePeer.port, activePeer.pair_code, input);
        await refreshPeerBoard(activePeer);
        return;
      }
      await api.createTask(input);
      await refreshBoard();
    },
    [activePeer, refreshBoard, refreshPeerBoard]
  );

  const handleUpdateTask = useCallback(
    async (input: UpdateTaskInput) => {
      if (activePeer) {
        await api.updateLanPeerTask(activePeer.host, activePeer.port, activePeer.pair_code, input);
        await refreshPeerBoard(activePeer);
        return;
      }
      await api.updateTask(input);
      await refreshBoard();
    },
    [activePeer, refreshBoard, refreshPeerBoard]
  );

  const handleToggleComplete = useCallback(
    async (id: string, completed: boolean) => {
      if (activePeer) {
        await api.completeLanPeerTask(
          activePeer.host,
          activePeer.port,
          activePeer.pair_code,
          id,
          completed
        );
        if (completed && expandedTaskId === id) setExpandedTaskId(null);
        await refreshPeerBoard(activePeer);
        return;
      }
      await api.completeTask(id, completed);
      if (completed && expandedTaskId === id) {
        setExpandedTaskId(null);
      }
      await refreshBoard();
    },
    [activePeer, expandedTaskId, refreshBoard, refreshPeerBoard]
  );

  const handleDeleteTask = useCallback(
    async (id: string) => {
      if (activePeer) {
        await api.deleteLanPeerTask(activePeer.host, activePeer.port, activePeer.pair_code, id);
        if (expandedTaskId === id) setExpandedTaskId(null);
        await refreshPeerBoard(activePeer);
        return;
      }
      await api.deleteTask(id);
      if (expandedTaskId === id) setExpandedTaskId(null);
      await refreshBoard();
    },
    [activePeer, expandedTaskId, refreshBoard, refreshPeerBoard]
  );

  const handleDropTaskToPool = useCallback(
    async (taskId: string, targetPoolId: string) => {
      setDraggingTaskId(null);
      const target = displayedTasks.find((t) => t.id === taskId);
      if (!target || target.pool_id === targetPoolId) return;
      if (activePeer) {
        if (isPeerReadOnly) return;
        await api.updateLanPeerTask(activePeer.host, activePeer.port, activePeer.pair_code, {
          id: taskId,
          pool_id: targetPoolId,
          manual_pool: true,
        });
        await refreshPeerBoard(activePeer);
        return;
      }
      await api.updateTask({
        id: taskId,
        pool_id: targetPoolId,
        manual_pool: true,
      });
      await refreshBoard();
    },
    [activePeer, displayedTasks, isPeerReadOnly, refreshBoard, refreshPeerBoard]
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

  const handleRenamePeer = useCallback(
    async (peerId: string, nextName: string) => {
      const nextPeers = (settings.lan.peers ?? []).map((p) =>
        p.id === peerId ? { ...p, name: nextName } : p
      );
      await handleSaveSettings({
        lan: { ...settings.lan, peers: nextPeers },
      });
    },
    [handleSaveSettings, settings.lan]
  );

  const handleRemovePeer = useCallback(
    async (peerId: string) => {
      const nextPeers = (settings.lan.peers ?? []).filter((p) => p.id !== peerId);
      if (activeTabId === peerId) {
        setActiveTabId('local');
      }
      await handleSaveSettings({
        lan: { ...settings.lan, peers: nextPeers },
      });
    },
    [activeTabId, handleSaveSettings, settings.lan]
  );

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

  const handleCreateAssignee = useCallback(
    async (name: string) => {
      await api.createAssignee({ name });
      await refreshBoard();
    },
    [refreshBoard]
  );

  const handleDeleteAssignee = useCallback(
    async (id: string) => {
      await api.deleteAssignee(id);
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

  // Collect distinct assignees on the active board for 1-click filtering when >= 2 owners exist
  const boardAssigneeFilters = useMemo(() => {
    const seen = new Map<string, { actual: string; label: string; count: number; isMe: boolean }>();
    for (const t of displayedTasks) {
      const actual = (t.assignee || DEFAULT_ASSIGNEE).trim() || DEFAULT_ASSIGNEE;
      const prev = seen.get(actual);
      if (prev) {
        prev.count += 1;
      } else {
        const info = resolveAssigneeDisplay(actual, assigneeContext);
        seen.set(actual, {
          actual,
          label: info.displayLabel,
          count: 1,
          isMe: info.isAssignedToMe,
        });
      }
    }
    return Array.from(seen.values());
  }, [assigneeContext, displayedTasks]);

  // Filter & group tasks per horizontal swimlane
  const tasksByPool = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = displayedTasks.filter((t) => {
      if (assigneeFilter) {
        const actual = (t.assignee || DEFAULT_ASSIGNEE).trim() || DEFAULT_ASSIGNEE;
        if (actual !== assigneeFilter) return false;
      }
      if (q) {
        const info = resolveAssigneeDisplay(t.assignee, assigneeContext);
        const hit =
          t.title.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          info.actualName.toLowerCase().includes(q) ||
          info.displayLabel.toLowerCase().includes(q) ||
          t.tags.some((tag) => tag.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });

    const map = new Map<string, TaskWithScore[]>();
    for (const p of displayedPools) map.set(p.id, []);
    const fallbackId =
      displayedPools.find((p) => p.id === 'inbox')?.id ?? displayedPools[0]?.id;

    for (const t of filtered) {
      const pid = t.pool_id && map.has(t.pool_id) ? t.pool_id : fallbackId;
      if (pid) {
        map.get(pid)?.push(t);
      }
    }
    return map;
  }, [assigneeContext, assigneeFilter, displayedPools, displayedTasks, searchQuery]);

  const activePeerLabel = activePeer
    ? activePeer.name || activePeer.peer_display_name || activePeer.host
    : undefined;

  return (
    <div
      data-visibility={visibilityMode}
      className={`w-full h-full flex flex-col p-3 gap-2.5 select-none ${
        isHidden ? 'ambient-mode' : ''
      } ${isDeepHidden ? 'deep-hidden-mode' : ''}`}
    >
      <ResizeHandles />

      {/* Floating Top Bar + Workspace Tabs + Quick Capture Shell (only visible in Active Mode) */}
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

        <WorkspaceTabs
          peers={settings.lan.peers ?? []}
          activeTabId={activeTabId}
          peerMetaMap={peerMetaMap}
          onSelectTab={(id) => {
            setActiveTabId(id);
            setExpandedTaskId(null);
            setAssigneeFilter(null);
          }}
          onRenamePeer={handleRenamePeer}
          onRemovePeer={handleRemovePeer}
          onOpenLanDrawer={(focusPeerId) => {
            setLanFocusPeerId(focusPeerId ?? null);
            setShowLanDrawer(true);
          }}
          onRefreshActivePeer={() => {
            if (activePeer) void refreshPeerBoard(activePeer);
          }}
        />

        <QuickCapture
          inputRef={quickInputRef}
          pools={displayedPools}
          assignees={displayedAssignees}
          windowFocused={windowFocused}
          seededChar={seededChar}
          readOnly={isPeerReadOnly}
          targetLabel={activePeerLabel}
          onConsumedSeededChar={() => setSeededChar(null)}
          onCreateTask={handleCreateTask}
          onInteractionLock={setInputLocked}
        />

        {/* Compact Assignee Quick Filter Strip (only shown when >= 2 assignees exist on current board) */}
        {boardAssigneeFilters.length >= 2 && (
          <div
            className="flex items-center gap-1.5 px-3.5 pb-2 overflow-x-auto text-[11px]"
          >
            <span className="inline-flex items-center gap-1 shrink-0" style={{ color: 'var(--text-muted)' }}>
              <User className="w-3 h-3" />
              <span>负责人：</span>
            </span>
            <button
              type="button"
              onClick={() => setAssigneeFilter(null)}
              className="px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 transition-colors"
              style={
                assigneeFilter === null
                  ? { background: 'var(--btn-active-bg)', color: 'var(--btn-active-text)' }
                  : { background: 'var(--btn-bg)', color: 'var(--text-secondary)' }
              }
            >
              全部 ({displayedTasks.length})
            </button>
            {boardAssigneeFilters.map((f) => (
              <button
                key={f.actual}
                type="button"
                onClick={() => setAssigneeFilter(assigneeFilter === f.actual ? null : f.actual)}
                className="px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 transition-colors"
                style={
                  assigneeFilter === f.actual
                    ? { background: 'var(--btn-active-bg)', color: 'var(--btn-active-text)' }
                    : f.isMe
                    ? {
                        background: 'var(--accent-soft)',
                        color: 'var(--accent)',
                      }
                    : { background: 'var(--btn-bg)', color: 'var(--text-secondary)' }
                }
                title={`按实际负责人「${f.actual}」筛选`}
              >
                {f.label} ({f.count})
              </button>
            ))}
          </div>
        )}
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
            {isPeerTab && activePeerLabel && (
              <button
                type="button"
                onClick={() => {
                  setActiveTabId('local');
                  setAssigneeFilter(null);
                }}
                className="px-1.5 py-0.2 rounded-full text-[10.5px] font-semibold"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                title="点击切回「我的待办」"
              >
                同事：{activePeerLabel}
              </button>
            )}
            <button
              type="button"
              onClick={handleWakeAndFocus}
              className="inline-flex items-center gap-1 font-semibold hover:opacity-80"
              style={{ color: 'var(--accent)' }}
              title="展开并输入待办（快捷键 Alt+Space，或直接键盘输入）"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>
                {displayedTasks.length === 0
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

      {isPeerTab && activePeerMeta && !activePeerMeta.online && !activePeerMeta.loading && !isHidden && (
        <div
          className="px-3 py-1.5 rounded-xl text-xs font-medium shrink-0 flex items-center justify-between gap-2"
          style={{ background: 'rgba(217, 78, 65, 0.14)', color: 'var(--danger)' }}
        >
          <span className="truncate">
            无法连接同事「{activePeerLabel}」：{activePeerMeta.error || '对方离线或配对码已更新'}
          </span>
          <button
            type="button"
            onClick={() => activePeer && void refreshPeerBoard(activePeer)}
            className="px-2 py-0.5 rounded-md text-[11px] font-semibold shrink-0"
            style={{ background: 'var(--btn-bg)', color: 'var(--text-primary)' }}
          >
            重试
          </button>
        </div>
      )}

      {/* Horizontal Multi-Column Swimlanes */}
      <main className="flex-1 min-h-0 flex gap-3 overflow-x-auto overflow-y-hidden pb-0.5">
        {displayedPools.map((pool) => (
          <Swimlane
            key={`${activeTabId}:${pool.id}`}
            pool={pool}
            pools={displayedPools}
            assignees={displayedAssignees}
            assigneeContext={assigneeContext}
            readOnly={isPeerReadOnly}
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

      {showLanDrawer && (
        <LanPeersDrawer
          settings={settings}
          assignees={assignees}
          initialFocusPeerId={lanFocusPeerId}
          onSaveSettings={handleSaveSettings}
          onCreateAssignee={handleCreateAssignee}
          onDeleteAssignee={handleDeleteAssignee}
          onSelectPeerTab={(peerId) => {
            setActiveTabId(peerId);
            setExpandedTaskId(null);
            setAssigneeFilter(null);
          }}
          onClose={() => {
            setShowLanDrawer(false);
            setLanFocusPeerId(null);
          }}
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
