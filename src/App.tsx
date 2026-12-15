import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  CalendarDays,
  ExternalLink,
  EyeOff,
  GripHorizontal,
  Plus,
  User,
  Users,
  Wifi,
} from 'lucide-react';
import type {
  AppSettings,
  Assignee,
  CreatePoolInput,
  CreateTaskInput,
  LanPeerTab,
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
import {
  buildColleagueColumns,
  COLLEAGUES_TAB_ID,
  countColleagueTodoTasks,
  type ColleagueColumn,
} from './lib/colleagues';
import {
  buildDateSummaryMap,
  DATE_TAB_ID,
  filterTasksForDate,
  formatDefaultDeadlineForDate,
  formatLocalDateKey,
  shouldShowInMyTodos,
} from './lib/dateView';
import { DEFAULT_REMINDER_PULSE_CONFIG } from './lib/reminderPulse';
import { useIdleAmbient } from './hooks/useIdleAmbient';
import { useCountdownPulse } from './hooks/useCountdownPulse';
import { ResizeHandles } from './components/ResizeHandles';
import { TopBar } from './components/TopBar';
import { WorkspaceTabs, type PeerConnectionMeta } from './components/WorkspaceTabs';
import { DateTimelineBar } from './components/DateTimelineBar';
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
  colleagues_window_bounds: null,
  colleagues_window_open: false,
  reminder_pulse: DEFAULT_REMINDER_PULSE_CONFIG,
};

function readInitialWindowConfig(): { windowMode: 'main' | 'colleagues'; initialTab: string } {
  if (typeof window === 'undefined') {
    return { windowMode: 'main', initialTab: 'local' };
  }
  const params = new URLSearchParams(window.location.search);
  const isColleagues = params.get('window') === 'colleagues';
  const requestedTab = params.get('tab');
  if (isColleagues) {
    return {
      windowMode: 'colleagues',
      initialTab: requestedTab && requestedTab !== 'local' ? requestedTab : COLLEAGUES_TAB_ID,
    };
  }
  return {
    windowMode: 'main',
    initialTab: requestedTab || 'local',
  };
}

export function App() {
  const initialWin = useMemo(() => readInitialWindowConfig(), []);
  const windowMode = initialWin.windowMode;
  const isColleaguesWindow = windowMode === 'colleagues';

  const [pools, setPools] = useState<Pool[]>([]);
  const [tasks, setTasks] = useState<TaskWithScore[]>([]);
  const [assignees, setAssignees] = useState<Assignee[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);

  // Multi-tab workspace state: 'local' | 'dates' | 'colleagues' | peer.id
  const [activeTabId, setActiveTabId] = useState<string>(initialWin.initialTab);
  const [peerBoards, setPeerBoards] = useState<Record<string, PeerBoardResponse>>({});
  const [peerMetaMap, setPeerMetaMap] = useState<Record<string, PeerConnectionMeta>>({});
  const [assigneeFilter, setAssigneeFilter] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>(() => formatLocalDateKey(new Date()));
  const [showEmptyDatePools, setShowEmptyDatePools] = useState(false);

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
  const [dateSurfaceLocked, setDateSurfaceLocked] = useState(false);
  const [windowFocused, setWindowFocused] = useState(() =>
    typeof document !== 'undefined' ? document.hasFocus() : true
  );
  const [previewEffectOverride, setPreviewEffectOverride] = useState<PulseEffectStyle | null>(null);
  const [seededChar, setSeededChar] = useState<string | null>(null);
  const [seededPrefix, setSeededPrefix] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const quickInputRef = useRef<HTMLInputElement>(null);

  const isDateTab = !isColleaguesWindow && activeTabId === DATE_TAB_ID;
  const isColleaguesTab = activeTabId === COLLEAGUES_TAB_ID;

  // Resolve currently active single LAN peer tab (null on 'local', 'dates', or 'colleagues')
  const activePeer = useMemo(() => {
    if (
      activeTabId === 'local' ||
      activeTabId === DATE_TAB_ID ||
      activeTabId === COLLEAGUES_TAB_ID
    ) {
      return null;
    }
    return (settings.lan.peers ?? []).find((p) => p.id === activeTabId) ?? null;
  }, [activeTabId, settings.lan.peers]);

  // If the active peer was removed, cleanly fall back to default tab for this window
  useEffect(() => {
    if (
      activeTabId !== 'local' &&
      activeTabId !== DATE_TAB_ID &&
      activeTabId !== COLLEAGUES_TAB_ID &&
      !activePeer
    ) {
      setActiveTabId(isColleaguesWindow ? COLLEAGUES_TAB_ID : 'local');
      setExpandedTaskId(null);
      setAssigneeFilter(null);
    }
  }, [activePeer, activeTabId, isColleaguesWindow]);

  const activePeerBoard = activePeer ? peerBoards[activePeer.id] ?? null : null;
  const activePeerMeta = activePeer ? peerMetaMap[activePeer.id] : undefined;
  const isPeerTab = activePeer !== null;
  const isPeerReadOnly = isPeerTab && !(activePeerBoard?.allow_write ?? activePeerMeta?.allowWrite ?? false);

  const todayKey = useMemo(() => formatLocalDateKey(new Date(nowTick)), [nowTick]);
  const dateSummaryMap = useMemo(() => buildDateSummaryMap(tasks), [tasks]);
  const selectedDateStats = useMemo(
    () => dateSummaryMap.get(selectedDate) ?? { todo: 0, done: 0, total: 0 },
    [dateSummaryMap, selectedDate]
  );

  const displayedPools = isPeerTab ? activePeerBoard?.pools ?? [] : pools;
  const displayedTasks = useMemo(() => {
    if (isPeerTab) return activePeerBoard?.tasks ?? [];
    if (isDateTab) return filterTasksForDate(tasks, selectedDate);
    return tasks.filter((t) => shouldShowInMyTodos(t, todayKey));
  }, [activePeerBoard?.tasks, isDateTab, isPeerTab, selectedDate, tasks, todayKey]);
  const displayedAssignees = isPeerTab ? activePeerBoard?.assignees ?? [] : assignees;

  // Build unified "同事待办" columns (local &assignee colleagues + connected LAN peers)
  const colleagueColumns = useMemo<ColleagueColumn[]>(() => {
    if (!isColleaguesTab) return [];
    return buildColleagueColumns({
      localPools: pools,
      localTasks: tasks,
      localAssignees: assignees,
      settings,
      peerBoards,
      peerMetaMap,
      searchQuery,
    });
  }, [assignees, isColleaguesTab, peerBoards, peerMetaMap, pools, searchQuery, settings, tasks]);

  const colleaguesTodoCount = useMemo(
    () => countColleagueTodoTasks(tasks, peerBoards, settings.lan.peers ?? []),
    [peerBoards, settings.lan.peers, tasks]
  );

  // Tasks watched by the multi-stage countdown visual pulse scheduler (orbit / breathe 呼吸灯)
  const pulseTargetTasks = useMemo<TaskWithScore[]>(() => {
    if (isColleaguesTab) {
      return colleagueColumns.flatMap((col) => col.tasks);
    }
    return displayedTasks;
  }, [colleagueColumns, displayedTasks, isColleaguesTab]);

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

  // Track real OS window focus via both DOM focus/blur AND native Tauri per-window WindowEvent::Focused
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

  // Multi-stage deadline visual pulse scheduler (orbit / breathe 呼吸灯) — works identically
  // across 我的待办, 同事待办 (local + LAN), LAN peer tabs, AND the detached 同事便签 window!
  const effectivePulseConfig = settings.reminder_pulse ?? DEFAULT_REMINDER_PULSE_CONFIG;
  const { activePulses, liveNowMs, triggerPreviewPulse } = useCountdownPulse(
    pulseTargetTasks,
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

  // Locking Ambient surface while dragging cards, resizing width, or sliding/picking dates in hidden mode
  const lockedAmbientSurface =
    draggingTaskId !== null || resizingAmbientWidth || dateSurfaceLocked;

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

  // Engage native Windows WebView2 Low Memory Target Level per-window in Hidden / Deep-Hidden states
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
        if (!isColleaguesWindow) {
          void api.restoreFromDesktopTray();
        }
        setSeededChar(e.key);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [isColleaguesWindow, isHidden, isPeerReadOnly, wakeToActive]);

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

  const refreshPeerBoard = useCallback(async (peer: LanPeerTab) => {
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

  // Poll active single LAN colleague tab smoothly (3.5s) ONLY while viewing it & not deep-hidden
  useEffect(() => {
    if (!activePeer) return;
    void refreshPeerBoard(activePeer);
    if (isDeepHidden) return;
    const timer = window.setInterval(() => {
      void refreshPeerBoard(activePeer);
    }, 3500);
    return () => window.clearInterval(timer);
  }, [activePeer, isDeepHidden, refreshPeerBoard]);

  // Poll all connected LAN colleagues while on the unified "同事待办" page (4.5s, paused when deep-hidden)
  const peersList = settings.lan.peers ?? [];
  const peersSignature = useMemo(
    () => peersList.map((p) => `${p.id}:${p.host}:${p.port}:${p.pair_code}`).join('|'),
    [peersList]
  );

  useEffect(() => {
    if (!isColleaguesTab || peersList.length === 0) return;
    const fetchAll = () => {
      for (const peer of peersList) {
        void refreshPeerBoard(peer);
      }
    };
    fetchAll();
    if (isDeepHidden) return;
    const timer = window.setInterval(fetchAll, 4500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isColleaguesTab, isDeepHidden, peersSignature, refreshPeerBoard]);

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
          if (!isColleaguesWindow) {
            void api.restoreFromDesktopTray();
          }
          requestAnimationFrame(() => {
            quickInputRef.current?.focus();
          });
        });
        const u3 = await listen('score-tick', () => {
          const now = new Date();
          setNowTick(now.getTime());
          setTasks((prev) => sortTasksByBubble(prev.map((t) => rescoreTask(t, now))));
          setPeerBoards((prev) => {
            const keys = Object.keys(prev);
            if (keys.length === 0) return prev;
            const next: Record<string, PeerBoardResponse> = {};
            for (const k of keys) {
              const b = prev[k];
              next[k] = {
                ...b,
                tasks: sortTasksByBubble(b.tasks.map((t) => rescoreTask(t, now))),
              };
            }
            return next;
          });
        });
        const u4 = await listen<{ focused: boolean }>('window-focus-changed', (ev) => {
          setWindowFocused(Boolean(ev.payload?.focused));
        });
        const u5 = await listen('request-close-dialog', () => {
          if (isColleaguesWindow) return;
          setWindowFocused(true);
          wakeToActive();
          setShowCloseDialog(true);
        });
        const u6 = await listen('open-settings', () => {
          if (isColleaguesWindow) return;
          setWindowFocused(true);
          wakeToActive();
          setShowSettings(true);
        });
        const u7 = await listen('enter-ambient', () => {
          enterAmbientNow();
        });
        const u8 = await listen<{ tab?: string }>('select-colleagues-tab', (ev) => {
          const nextTab = ev.payload?.tab;
          if (nextTab && nextTab !== 'local') {
            setActiveTabId(nextTab);
            setExpandedTaskId(null);
            setAssigneeFilter(null);
          }
          setWindowFocused(true);
          wakeToActive();
        });

        if (disposed) {
          u1();
          u2();
          u3();
          u4();
          u5();
          u6();
          u7();
          u8();
        } else {
          unlisteners.push(u1, u2, u3, u4, u5, u6, u7, u8);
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
  }, [enterAmbientNow, isColleaguesWindow, refreshBoard, wakeToActive]);

  // CRUD Handlers (seamlessly routed to local board OR writable LAN colleague tab)
  const handleCreateTask = useCallback(
    async (input: CreateTaskInput) => {
      if (activePeer) {
        await api.createLanPeerTask(activePeer.host, activePeer.port, activePeer.pair_code, input);
        await refreshPeerBoard(activePeer);
        return;
      }
      const payload: CreateTaskInput =
        isDateTab && selectedDate !== todayKey && input.deadline_at === undefined
          ? { ...input, deadline_at: formatDefaultDeadlineForDate(selectedDate) }
          : input;
      await api.createTask(payload);
      await refreshBoard();
    },
    [activePeer, isDateTab, refreshBoard, refreshPeerBoard, selectedDate, todayKey]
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

  // Per-peer CRUD helpers for embedded LAN columns inside the unified "同事待办" page
  const makePeerColumnHandlers = useCallback(
    (peer: LanPeerTab) => ({
      onToggleComplete: async (id: string, completed: boolean) => {
        await api.completeLanPeerTask(peer.host, peer.port, peer.pair_code, id, completed);
        if (completed && expandedTaskId === id) setExpandedTaskId(null);
        await refreshPeerBoard(peer);
      },
      onUpdateTask: async (input: UpdateTaskInput) => {
        await api.updateLanPeerTask(peer.host, peer.port, peer.pair_code, input);
        await refreshPeerBoard(peer);
      },
      onDeleteTask: async (id: string) => {
        await api.deleteLanPeerTask(peer.host, peer.port, peer.pair_code, id);
        if (expandedTaskId === id) setExpandedTaskId(null);
        await refreshPeerBoard(peer);
      },
    }),
    [expandedTaskId, refreshPeerBoard]
  );

  const handleDropTaskToPool = useCallback(
    async (taskId: string, targetPoolId: string) => {
      setDraggingTaskId(null);
      // In "同事待办" view, dragging a local task onto another colleague column reassigns its assignee!
      if (isColleaguesTab && targetPoolId.startsWith('colleague:')) {
        const targetAssignee = targetPoolId.slice('colleague:'.length);
        const localTask = tasks.find((t) => t.id === taskId);
        if (!localTask || localTask.assignee === targetAssignee) return;
        await api.updateTask({ id: taskId, assignee: targetAssignee });
        await refreshBoard();
        return;
      }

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
    [activePeer, displayedTasks, isColleaguesTab, isPeerReadOnly, refreshBoard, refreshPeerBoard, tasks]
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
        setActiveTabId(isColleaguesWindow ? COLLEAGUES_TAB_ID : 'local');
      }
      await handleSaveSettings({
        lan: { ...settings.lan, peers: nextPeers },
      });
    },
    [activeTabId, handleSaveSettings, isColleaguesWindow, settings.lan]
  );

  const handleToggleColleaguesWindow = useCallback(async (initialTab?: string) => {
    try {
      const opened = await api.toggleColleaguesWindow(initialTab);
      setSettings((s) => ({ ...s, colleagues_window_open: opened }));
    } catch (e) {
      setErrorBanner(`打开独立同事便签窗口失败：${String(e)}`);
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
    if (!isColleaguesWindow) {
      void api.restoreFromDesktopTray();
    }
    requestAnimationFrame(() => {
      quickInputRef.current?.focus();
    });
  }, [isColleaguesWindow, wakeToActive]);

  const handleMinimizeToTrayDesktop = useCallback(() => {
    setExpandedTaskId(null);
    enterAmbientNow();
    if (!isColleaguesWindow) {
      void api.minimizeToDesktopTray();
    }
  }, [enterAmbientNow, isColleaguesWindow]);

  const handleQuickAddForColleague = useCallback(
    (actualAssigneeName: string) => {
      setWindowFocused(true);
      wakeToActive();
      setSeededPrefix(`&${actualAssigneeName} `);
    },
    [wakeToActive]
  );

  const handleRequestClose = useCallback(() => {
    if (isColleaguesWindow) {
      void api.closeColleaguesWindow();
      return;
    }
    if (settings.close_action === 'tray') {
      void api.hideToTray();
    } else if (settings.close_action === 'quit') {
      void api.exitApp();
    } else {
      setWindowFocused(true);
      wakeToActive();
      setShowCloseDialog(true);
    }
  }, [isColleaguesWindow, settings.close_action, wakeToActive]);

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

  const handleSelectTab = useCallback((id: string) => {
    setActiveTabId(id);
    setExpandedTaskId(null);
    setAssigneeFilter(null);
  }, []);

  const effectiveNowTick = Math.max(nowTick, liveNowMs);

  // Collect distinct assignees on the active board for 1-click filtering when >= 2 owners exist
  const boardAssigneeFilters = useMemo(() => {
    if (isColleaguesTab) return [];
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
  }, [assigneeContext, displayedTasks, isColleaguesTab]);

  // Filter & group tasks per horizontal swimlane (for 'local' and single LAN peer tabs)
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

  const visiblePools = useMemo(() => {
    if (!isDateTab || showEmptyDatePools || searchQuery.trim().length > 0) {
      return displayedPools;
    }
    return displayedPools.filter((pool) => (tasksByPool.get(pool.id)?.length ?? 0) > 0);
  }, [displayedPools, isDateTab, searchQuery, showEmptyDatePools, tasksByPool]);

  const activePeerLabel = activePeer
    ? activePeer.name || activePeer.peer_display_name || activePeer.host
    : undefined;

  const currentVisibleTaskCount = isColleaguesTab
    ? pulseTargetTasks.length
    : displayedTasks.length;

  return (
    <div
      data-visibility={visibilityMode}
      data-window-mode={windowMode}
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
          windowMode={windowMode}
          windowFocused={windowFocused}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onTogglePin={() => void handleTogglePin()}
          onOpacityChange={(a) => void handleOpacityChange(a)}
          onToggleTheme={(t) => void handleToggleTheme(t)}
          onOpenAiDrawer={() => setShowAiDrawer(true)}
          onOpenSettings={() => setShowSettings(true)}
          onPreviewAmbient={enterAmbientNow}
          onMinimizeToTrayDesktop={handleMinimizeToTrayDesktop}
          onRequestClose={handleRequestClose}
          onLockPopover={setTopbarPopoverLocked}
        />

        <WorkspaceTabs
          windowMode={windowMode}
          peers={peersList}
          activeTabId={activeTabId}
          colleaguesTodoCount={colleaguesTodoCount}
          colleaguesWindowOpen={settings.colleagues_window_open}
          peerMetaMap={peerMetaMap}
          onSelectTab={handleSelectTab}
          onRenamePeer={handleRenamePeer}
          onRemovePeer={handleRemovePeer}
          onOpenLanDrawer={(focusPeerId) => {
            setLanFocusPeerId(focusPeerId ?? null);
            setShowLanDrawer(true);
          }}
          onRefreshActivePeer={() => {
            if (activePeer) void refreshPeerBoard(activePeer);
          }}
          onToggleColleaguesWindow={
            isColleaguesWindow ? undefined : (tab) => void handleToggleColleaguesWindow(tab)
          }
        />

        <QuickCapture
          inputRef={quickInputRef}
          pools={displayedPools}
          assignees={displayedAssignees}
          windowFocused={windowFocused}
          seededChar={seededChar}
          seededPrefix={seededPrefix}
          readOnly={isPeerReadOnly}
          targetLabel={activePeerLabel}
          placeholderOverride={
            isColleaguesTab
              ? '给同事指派待办：输入任务 + &同事名（如 核对接口 &张三 !P0 due:18:00）'
              : isDateTab
              ? `录入到 ${selectedDate}${selectedDate === todayKey ? '（今天）' : ''}：支持 #分类 !优先级 @紧急度 due-`
              : undefined
          }
          onConsumedSeededChar={() => setSeededChar(null)}
          onConsumedSeededPrefix={() => setSeededPrefix(null)}
          onCreateTask={handleCreateTask}
          onInteractionLock={setInputLocked}
        />

        {/* Compact Assignee Quick Filter Strip (only shown when >= 2 assignees exist on current board) */}
        {boardAssigneeFilters.length >= 2 && (
          <div className="flex items-center gap-1.5 px-3.5 pb-2 overflow-x-auto text-[11px]">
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

      {/* Always-present compact floating entry, drag grip & sticky-note tab switcher in Hidden / Deep-Hidden states */}
      {isHidden && (
        <div
          onMouseEnter={onEnterAmbientSurface}
          onMouseLeave={onLeaveAmbientSurface}
          className="flex flex-wrap items-center gap-1.5 w-fit max-w-full shrink-0 transition-opacity duration-200"
          style={{
            opacity: isDeepHidden ? Math.max(0.24, settings.deep_hide_opacity) : 0.96,
          }}
        >
          {/* Drag + Quick Capture Pill */}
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
              title={
                isColleaguesWindow
                  ? '展开同事便签并快速录入'
                  : '展开并输入待办（快捷键 Alt+Space，或直接键盘输入）'
              }
            >
              <Plus className="w-3.5 h-3.5" />
              <span>
                {currentVisibleTaskCount === 0
                  ? isColleaguesTab
                    ? '暂无同事待办 · 点击指派或匹配'
                    : isDateTab
                    ? `${selectedDate} 暂无待办 · 点击录入`
                    : '暂无待办 · 点击录入 (Alt+Space)'
                  : isColleaguesWindow
                  ? '录入同事待办'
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

          {/* Compact Hidden-Mode Sticky-Note Page Switcher (switches WITHOUT leaving Hidden Mode!) */}
          <div
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10.5px] font-medium"
            style={{
              background: 'var(--lane-header-ambient-bg)',
              boxShadow: 'var(--lane-header-ambient-shadow)',
              border: '1px solid var(--chip-border)',
            }}
          >
            {!isColleaguesWindow && (
              <>
                <button
                  type="button"
                  onClick={() => handleSelectTab('local')}
                  className="px-2 py-0.5 rounded-full whitespace-nowrap transition-colors"
                  style={
                    activeTabId === 'local'
                      ? { background: 'var(--btn-active-bg)', color: 'var(--btn-active-text)' }
                      : { color: 'var(--text-secondary)' }
                  }
                  title="在隐藏态直接切换至「我的待办」"
                >
                  我的
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectTab(DATE_TAB_ID)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full whitespace-nowrap transition-colors"
                  style={
                    activeTabId === DATE_TAB_ID
                      ? { background: 'var(--btn-active-bg)', color: 'var(--btn-active-text)' }
                      : { color: 'var(--text-secondary)' }
                  }
                  title={`在隐藏态直接切换至「按日期」视图（${selectedDate}）`}
                >
                  <CalendarDays className="w-2.5 h-2.5" />
                  <span>日期</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => handleSelectTab(COLLEAGUES_TAB_ID)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full whitespace-nowrap transition-colors"
              style={
                activeTabId === COLLEAGUES_TAB_ID
                  ? { background: 'var(--btn-active-bg)', color: 'var(--btn-active-text)' }
                  : { color: 'var(--text-secondary)' }
              }
              title="在隐藏态直接切换至「同事待办」"
            >
              <Users className="w-2.5 h-2.5" />
              <span>同事</span>
              {colleaguesTodoCount > 0 && (
                <span className="font-mono text-[9.5px] opacity-85">{colleaguesTodoCount}</span>
              )}
            </button>
            {peersList.map((peer) => {
              const online = peerMetaMap[peer.id]?.online ?? false;
              const label = peer.name || peer.peer_display_name || peer.host;
              return (
                <button
                  key={peer.id}
                  type="button"
                  onClick={() => handleSelectTab(peer.id)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full whitespace-nowrap max-w-[90px] transition-colors"
                  style={
                    activeTabId === peer.id
                      ? { background: 'var(--btn-active-bg)', color: 'var(--btn-active-text)' }
                      : { color: 'var(--text-secondary)' }
                  }
                  title={`在隐藏态直接查看局域网同事「${label}」`}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ background: online ? 'var(--success)' : 'var(--text-muted)' }}
                  />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
            {!isColleaguesWindow && !isDeepHidden && (
              <button
                type="button"
                onClick={() =>
                  void handleToggleColleaguesWindow(
                    activeTabId !== 'local' && activeTabId !== DATE_TAB_ID
                      ? activeTabId
                      : COLLEAGUES_TAB_ID
                  )
                }
                className="p-1 rounded-full opacity-70 hover:opacity-100"
                style={{
                  color: settings.colleagues_window_open ? 'var(--accent)' : 'var(--text-secondary)',
                }}
                title={
                  settings.colleagues_window_open
                    ? '关闭独立「同事便签」副窗口'
                    : '弹出独立悬浮「同事便签」副窗口'
                }
              >
                <ExternalLink className="w-2.5 h-2.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Persistent Date Timeline Bar sitting cleanly between Tabs/Chrome and Todo Swimlanes in BOTH Active & Hidden Modes */}
      {isDateTab && !isColleaguesWindow && (
        <DateTimelineBar
          selectedDate={selectedDate}
          todayKey={todayKey}
          summaryMap={dateSummaryMap}
          selectedStats={selectedDateStats}
          showEmptyPools={showEmptyDatePools}
          compactAmbient={isHidden}
          deepHidden={isDeepHidden}
          deepHideOpacity={settings.deep_hide_opacity}
          onSelectDate={(dateKey) => {
            setSelectedDate(dateKey);
            setExpandedTaskId(null);
          }}
          onToggleShowEmptyPools={() => setShowEmptyDatePools((prev) => !prev)}
          onLockPopover={setTopbarPopoverLocked}
          onLockSurface={setDateSurfaceLocked}
          onEnterSurface={onEnterAmbientSurface}
          onLeaveSurface={onLeaveAmbientSurface}
        />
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

      {/* Horizontal Multi-Column Swimlanes (Unified Colleagues View OR Pool Swimlanes) */}
      <main className="flex-1 min-h-0 flex gap-3 overflow-x-auto overflow-y-hidden pb-0.5">
        {isColleaguesTab ? (
          colleagueColumns.length === 0 ? (
            !isHidden ? (
              <div
                className="flex-1 rounded-2xl border border-dashed flex flex-col items-center justify-center gap-3 p-6 text-center"
                style={{
                  background: 'var(--lane-bg)',
                  borderColor: 'var(--chip-border)',
                  color: 'var(--text-secondary)',
                }}
              >
                <div
                  className="w-10 h-10 rounded-2xl flex items-center justify-center"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  <Users className="w-5 h-5" />
                </div>
                <div className="space-y-1 max-w-md">
                  <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                    同事待办便签页 · 统一管理他人任务与局域网同事看板
                  </p>
                  <p className="text-xs leading-relaxed">
                    在上方快录栏输入 <b>任务内容 &amp;同事名</b>（例如 <code>核对接口文档 &amp;张三 !P0 due:18:00</code>）即可按同事一人一栏自动铺开；也可以连接同局域网同事，将对方的实时待办与本机指派任务同屏管理，均支持倒计时呼吸灯与自动隐藏。
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setWindowFocused(true);
                      wakeToActive();
                      setSeededPrefix('&');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-opacity hover:opacity-90"
                    style={{ background: 'var(--accent)', color: '#fff' }}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>快速指派给同事（&amp;）</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLanFocusPeerId(null);
                      setShowLanDrawer(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors"
                    style={{
                      background: 'var(--btn-bg)',
                      color: 'var(--text-primary)',
                      border: '1px solid var(--chip-border)',
                    }}
                  >
                    <Wifi className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                    <span>局域网匹配同事</span>
                  </button>
                </div>
              </div>
            ) : null
          ) : (
            colleagueColumns.map((col) => {
              const lanHandlers = col.peer ? makePeerColumnHandlers(col.peer) : null;
              return (
                <Swimlane
                  key={col.key}
                  pool={col.pool}
                  pools={col.editorPools}
                  assignees={col.editorAssignees}
                  assigneeContext={col.assigneeContext}
                  hideAssigneePill={col.kind === 'local'}
                  headerBadge={col.sourceBadge}
                  headerTooltip={col.headerTooltip}
                  onlineDot={col.kind === 'lan' ? Boolean(col.peerOnline) : null}
                  emptyHint={
                    col.kind === 'local' && col.actualAssignee
                      ? `拖拽卡片改派给「${col.pool.name}」，或点右上角 + 快速指派`
                      : col.peerOnline
                      ? '对方当前暂无待办'
                      : col.peerError || '对方暂未在线'
                  }
                  onHeaderQuickAdd={
                    col.kind === 'local' && col.actualAssignee
                      ? () => handleQuickAddForColleague(col.actualAssignee!)
                      : undefined
                  }
                  onHeaderOpenDetail={
                    col.kind === 'lan' && col.peer
                      ? () => handleSelectTab(col.peer!.id)
                      : undefined
                  }
                  readOnly={col.readOnly}
                  tasks={col.tasks}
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
                  onToggleComplete={lanHandlers ? lanHandlers.onToggleComplete : handleToggleComplete}
                  onUpdateTask={lanHandlers ? lanHandlers.onUpdateTask : handleUpdateTask}
                  onDeleteTask={lanHandlers ? lanHandlers.onDeleteTask : handleDeleteTask}
                  onDropTaskToPool={handleDropTaskToPool}
                  onDragStartTask={setDraggingTaskId}
                  onDragEndTask={() => setDraggingTaskId(null)}
                  onResizeAmbientWidth={handleResizeAmbientWidth}
                  onResizingStateChange={setResizingAmbientWidth}
                  onEnterAmbientSurface={onEnterAmbientSurface}
                  onLeaveAmbientSurface={onLeaveAmbientSurface}
                />
              );
            })
          )
        ) : isDateTab && visiblePools.length === 0 ? (
          !isHidden ? (
            <div
              className="flex-1 rounded-2xl border border-dashed flex flex-col items-center justify-center gap-3 p-6 text-center"
              style={{
                background: 'var(--lane-bg)',
                borderColor: 'var(--chip-border)',
                color: 'var(--text-secondary)',
              }}
            >
              <CalendarDays className="w-8 h-8 opacity-45" style={{ color: 'var(--accent)' }} />
              <div className="space-y-1 max-w-md">
                <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {selectedDate}
                  {selectedDate === todayKey ? '（今天）' : ''} 暂无待办或完成记录
                </div>
                <p className="text-xs leading-relaxed">
                  可左右拖动或 Ctrl+滚轮滑动上方日期滚轮、点击右侧日历选择标点日期，或直接录入一条安排到该日期的待办。
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleWakeAndFocus}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium"
                  style={{ background: 'var(--btn-active-bg)', color: 'var(--btn-active-text)' }}
                >
                  + 录入 {selectedDate} 待办
                </button>
                <button
                  type="button"
                  onClick={() => setShowEmptyDatePools(true)}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium"
                  style={{ background: 'var(--btn-bg)', color: 'var(--text-primary)' }}
                >
                  显示全部分类栏
                </button>
              </div>
            </div>
          ) : null
        ) : (
          visiblePools.map((pool) => (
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
          ))
        )}
      </main>

      {/* Mounted-on-demand Drawers */}
      {showAiDrawer && !isColleaguesWindow && (
        <AiSummaryDrawer onClose={() => setShowAiDrawer(false)} />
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
            handleSelectTab(peerId);
          }}
          onClose={() => {
            setShowLanDrawer(false);
            setLanFocusPeerId(null);
          }}
        />
      )}

      {showCloseDialog && !isColleaguesWindow && (
        <CloseConfirmModal
          onChoose={handleConfirmClose}
          onCancel={() => setShowCloseDialog(false)}
        />
      )}
    </div>
  );
}

export default App;
