import type {
  AppSettings,
  BoardState,
  CreatePoolInput,
  CreateTaskInput,
  DailySnapshot,
  DailySummaryContext,
  DeadlineAlertsResult,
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
      version: '0.1.0',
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
