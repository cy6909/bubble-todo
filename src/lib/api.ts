import type {
  AppSettings,
  Assignee,
  BoardState,
  CreateAssigneeInput,
  CreatePoolInput,
  CreateTaskInput,
  DailySnapshot,
  DailySummaryContext,
  DeadlineAlertsResult,
  DiscoveredPeer,
  LanPeerHandshake,
  LanStatusInfo,
  PeerBoardResponse,
  Pool,
  RuntimeInfo,
  SnapshotTriggerResult,
  TaskWithScore,
  UpdatePoolInput,
  UpdateTaskInput,
} from '../types';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

/** Local HTTP fallback URL when previewing frontend in a standard browser with desktop app running. */
const LOCAL_API_BASE = 'http://127.0.0.1:17890';

export const api = {
  async getBoardState(): Promise<BoardState> {
    if (isTauriRuntime()) {
      return tauriInvoke<BoardState>('get_board_state');
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/board`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  },

  async createTask(input: CreateTaskInput): Promise<TaskWithScore> {
    if (isTauriRuntime()) {
      return tauriInvoke<TaskWithScore>('create_task', { input });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!resp.ok) throw new Error(await resp.text());
    return resp.json();
  },

  async updateTask(input: UpdateTaskInput): Promise<TaskWithScore> {
    if (isTauriRuntime()) {
      return tauriInvoke<TaskWithScore>('update_task', { input });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/tasks/${encodeURIComponent(input.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!resp.ok) throw new Error(await resp.text());
    return resp.json();
  },

  async completeTask(id: string, completed: boolean): Promise<TaskWithScore> {
    if (isTauriRuntime()) {
      return tauriInvoke<TaskWithScore>('complete_task', { id, completed });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/tasks/${encodeURIComponent(id)}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ completed }),
    });
    if (!resp.ok) throw new Error(await resp.text());
    return resp.json();
  },

  async deleteTask(id: string): Promise<void> {
    if (isTauriRuntime()) {
      return tauriInvoke<void>('delete_task', { id });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/tasks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!resp.ok) throw new Error(await resp.text());
  },

  async createPool(input: CreatePoolInput): Promise<Pool> {
    if (isTauriRuntime()) {
      return tauriInvoke<Pool>('create_pool', { input });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/pools`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!resp.ok) throw new Error(await resp.text());
    return resp.json();
  },

  async updatePool(input: UpdatePoolInput): Promise<Pool> {
    if (isTauriRuntime()) {
      return tauriInvoke<Pool>('update_pool', { input });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/pools/${encodeURIComponent(input.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!resp.ok) throw new Error(await resp.text());
    return resp.json();
  },

  async deletePool(poolId: string): Promise<void> {
    if (isTauriRuntime()) {
      return tauriInvoke<void>('delete_pool', { poolId });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/pools/${encodeURIComponent(poolId)}`, {
      method: 'DELETE',
    });
    if (!resp.ok) throw new Error(await resp.text());
  },

  async listAssignees(): Promise<Assignee[]> {
    if (isTauriRuntime()) {
      return tauriInvoke<Assignee[]>('list_assignees');
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/assignees`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  },

  async createAssignee(input: CreateAssigneeInput): Promise<Assignee> {
    if (isTauriRuntime()) {
      return tauriInvoke<Assignee>('create_assignee', { input });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/assignees`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!resp.ok) throw new Error(await resp.text());
    return resp.json();
  },

  async deleteAssignee(assigneeId: string): Promise<void> {
    if (isTauriRuntime()) {
      return tauriInvoke<void>('delete_assignee', { assigneeId });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/assignees/${encodeURIComponent(assigneeId)}`, {
      method: 'DELETE',
    });
    if (!resp.ok) throw new Error(await resp.text());
  },

  async getLanStatus(): Promise<LanStatusInfo> {
    if (isTauriRuntime()) {
      return tauriInvoke<LanStatusInfo>('get_lan_status');
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/lan-client/status`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  },

  async discoverLanPeers(): Promise<DiscoveredPeer[]> {
    if (isTauriRuntime()) {
      return tauriInvoke<DiscoveredPeer[]>('discover_lan_peers');
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/lan-client/discover`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  },

  async probeLanPeer(host: string, port: number): Promise<LanPeerHandshake> {
    if (isTauriRuntime()) {
      return tauriInvoke<LanPeerHandshake>('probe_lan_peer', { host, port });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/lan-client/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host, port }),
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
      throw new Error(err.error || `HTTP ${resp.status}`);
    }
    return resp.json();
  },

  async fetchLanPeerBoard(
    host: string,
    port: number,
    pairCode: string
  ): Promise<PeerBoardResponse> {
    if (isTauriRuntime()) {
      return tauriInvoke<PeerBoardResponse>('fetch_lan_peer_board', {
        host,
        port,
        pairCode,
      });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/lan-client/board`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host, port, pair_code: pairCode }),
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
      throw new Error(err.error || `HTTP ${resp.status}`);
    }
    return resp.json();
  },

  async createLanPeerTask(
    host: string,
    port: number,
    pairCode: string,
    input: CreateTaskInput
  ): Promise<TaskWithScore> {
    if (isTauriRuntime()) {
      return tauriInvoke<TaskWithScore>('create_lan_peer_task', {
        host,
        port,
        pairCode,
        input,
      });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/lan-client/tasks/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host, port, pair_code: pairCode, input }),
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
      throw new Error(err.error || `HTTP ${resp.status}`);
    }
    return resp.json();
  },

  async updateLanPeerTask(
    host: string,
    port: number,
    pairCode: string,
    input: UpdateTaskInput
  ): Promise<TaskWithScore> {
    if (isTauriRuntime()) {
      return tauriInvoke<TaskWithScore>('update_lan_peer_task', {
        host,
        port,
        pairCode,
        input,
      });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/lan-client/tasks/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host, port, pair_code: pairCode, input }),
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
      throw new Error(err.error || `HTTP ${resp.status}`);
    }
    return resp.json();
  },

  async completeLanPeerTask(
    host: string,
    port: number,
    pairCode: string,
    taskId: string,
    completed: boolean
  ): Promise<TaskWithScore> {
    if (isTauriRuntime()) {
      return tauriInvoke<TaskWithScore>('complete_lan_peer_task', {
        host,
        port,
        pairCode,
        taskId,
        completed,
      });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/lan-client/tasks/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host, port, pair_code: pairCode, task_id: taskId, completed }),
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
      throw new Error(err.error || `HTTP ${resp.status}`);
    }
    return resp.json();
  },

  async deleteLanPeerTask(
    host: string,
    port: number,
    pairCode: string,
    taskId: string
  ): Promise<void> {
    if (isTauriRuntime()) {
      return tauriInvoke<void>('delete_lan_peer_task', {
        host,
        port,
        pairCode,
        taskId,
      });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/lan-client/tasks/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host, port, pair_code: pairCode, task_id: taskId }),
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
      throw new Error(err.error || `HTTP ${resp.status}`);
    }
  },

  async updateSettings(input: Partial<AppSettings>): Promise<AppSettings> {
    if (isTauriRuntime()) {
      return tauriInvoke<AppSettings>('update_settings', { input });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!resp.ok) throw new Error(await resp.text());
    return resp.json();
  },

  async setAlwaysOnTop(alwaysOnTop: boolean): Promise<AppSettings> {
    if (isTauriRuntime()) {
      return tauriInvoke<AppSettings>('set_always_on_top', { alwaysOnTop });
    }
    throw new Error('Window pin requires desktop runtime');
  },

  async hideToTray(): Promise<void> {
    if (isTauriRuntime()) {
      return tauriInvoke<void>('hide_to_tray');
    }
  },

  async exitApp(): Promise<void> {
    if (isTauriRuntime()) {
      return tauriInvoke<void>('exit_app');
    }
  },

  async setLowMemoryMode(low: boolean): Promise<void> {
    if (isTauriRuntime()) {
      return tauriInvoke<void>('set_low_memory_mode', { low });
    }
  },

  async openColleaguesWindow(initialTab?: string): Promise<void> {
    if (isTauriRuntime()) {
      return tauriInvoke<void>('open_colleagues_window', {
        initialTab: initialTab ?? null,
      });
    }
    if (typeof window !== 'undefined') {
      const qs = initialTab && initialTab !== 'colleagues'
        ? `?window=colleagues&tab=${encodeURIComponent(initialTab)}`
        : '?window=colleagues';
      window.open(`${window.location.pathname}${qs}`, 'bubble-todo-colleagues', 'width=560,height=640');
    }
  },

  async closeColleaguesWindow(): Promise<void> {
    if (isTauriRuntime()) {
      return tauriInvoke<void>('close_colleagues_window');
    }
    if (typeof window !== 'undefined') {
      window.close();
    }
  },

  async toggleColleaguesWindow(initialTab?: string): Promise<boolean> {
    if (isTauriRuntime()) {
      return tauriInvoke<boolean>('toggle_colleagues_window', {
        initialTab: initialTab ?? null,
      });
    }
    await this.openColleaguesWindow(initialTab);
    return true;
  },

  async isColleaguesWindowOpen(): Promise<boolean> {
    if (isTauriRuntime()) {
      return tauriInvoke<boolean>('is_colleagues_window_open');
    }
    return false;
  },

  async getDailySummaryContext(): Promise<DailySummaryContext> {
    if (isTauriRuntime()) {
      return tauriInvoke<DailySummaryContext>('get_daily_summary_context');
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/summary/daily`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  },

  async getDeadlineAlerts(withinHours = 24): Promise<DeadlineAlertsResult> {
    if (isTauriRuntime()) {
      return tauriInvoke<DeadlineAlertsResult>('get_deadline_alerts', { withinHours });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/alerts/deadlines?within_hours=${withinHours}`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  },

  async listSnapshots(limit = 14): Promise<DailySnapshot[]> {
    if (isTauriRuntime()) {
      return tauriInvoke<DailySnapshot[]>('list_snapshots', { limit });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/snapshots?limit=${limit}`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  },

  async triggerSnapshotNow(opts?: {
    cleanDone?: boolean;
    forceOverwrite?: boolean;
    aiSummary?: string;
  }): Promise<SnapshotTriggerResult> {
    if (isTauriRuntime()) {
      return tauriInvoke<SnapshotTriggerResult>('trigger_snapshot_now', {
        cleanDone: opts?.cleanDone,
        forceOverwrite: opts?.forceOverwrite ?? true,
        aiSummary: opts?.aiSummary,
      });
    }
    const resp = await fetch(`${LOCAL_API_BASE}/api/snapshots/trigger`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clean_done: opts?.cleanDone,
        force_overwrite: opts?.forceOverwrite ?? true,
        ai_summary: opts?.aiSummary,
      }),
    });
    if (!resp.ok) throw new Error(await resp.text());
    return resp.json();
  },

  async getRuntimeInfo(): Promise<RuntimeInfo> {
    if (isTauriRuntime()) {
      return tauriInvoke<RuntimeInfo>('get_runtime_info');
    }
    return {
      version: '0.4.2',
      db_path: 'browser-preview',
      api_url: LOCAL_API_BASE,
      mcp_http_default_url: 'http://127.0.0.1:17891/mcp',
      journal_mode: 'wal',
    };
  },

  async seedDemoTasks(): Promise<number> {
    if (isTauriRuntime()) {
      return tauriInvoke<number>('seed_demo_tasks');
    }
    return 0;
  },
};
