export type Priority = 'P0' | 'P1' | 'P2' | 'P3';
export type Urgency = 'high' | 'medium' | 'low';
export type TaskStatus = 'todo' | 'done';
export type BubbleTier = 'critical' | 'high' | 'normal' | 'done';
export type ThemeStyle = 'pastel-bubble' | 'warm-dusk';
export type VisibilityMode = 'active' | 'ambient' | 'deep-hidden';
export type CloseAction = 'ask' | 'tray' | 'quit';

export interface Pool {
  id: string;
  name: string;
  color: string;
  match_tags: string[];
  match_keywords: string[];
  sort_order: number;
  created_at: string;
}

export interface TaskWithScore {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: Priority;
  urgency: Urgency;
  tags: string[];
  pool_id: string | null;
  manual_pool: boolean;
  deadline_at: string | null;
  remind_before_minutes: number;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  bubble_score: number;
  card_opacity: number;
  tier: BubbleTier;
  is_overdue: boolean;
  seconds_until_deadline: number | null;
}

export type PulseEffectStyle = 'orbit' | 'breathe';
export type PulseStage = 'early' | 'stage1' | 'stage2' | 'stage3' | 'overdue';

export interface ReminderPulseConfig {
  enabled: boolean;
  effect_style: PulseEffectStyle;
  start_minutes_p0: number;
  start_minutes_p1: number;
  start_minutes_p2: number;
  start_minutes_p3: number;
  early_interval_sec: number;
  stage1_minutes: number;
  stage1_interval_sec: number;
  stage2_minutes: number;
  stage2_interval_sec: number;
  stage3_minutes: number;
  stage3_interval_sec: number;
  overdue_interval_sec: number;
}

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AppSettings {
  idle_hide_seconds: number;
  deep_hide_seconds: number;
  deep_hide_opacity: number;
  base_opacity: number;
  ambient_card_width: number;
  snapshot_time: string;
  auto_clean_done: boolean;
  keep_recent_done_hours: number;
  theme_style: ThemeStyle;
  always_on_top: boolean;
  global_shortcut: string;
  min_column_width: number;
  api_port: number;
  close_action: CloseAction;
  auto_start: boolean;
  window_bounds: WindowBounds | null;
  reminder_pulse: ReminderPulseConfig;
}

export interface BoardState {
  pools: Pool[];
  tasks: TaskWithScore[];
  settings: AppSettings;
}

export interface CreateTaskInput {
  title: string;
  description?: string;
  priority?: Priority;
  urgency?: Urgency;
  tags?: string[];
  pool_id?: string | null;
  manual_pool?: boolean;
  auto_create_pool?: boolean;
  deadline_at?: string | null;
  remind_before_minutes?: number;
}

export interface UpdateTaskInput {
  id: string;
  title?: string;
  description?: string;
  status?: TaskStatus;
  priority?: Priority;
  urgency?: Urgency;
  tags?: string[];
  pool_id?: string | null;
  manual_pool?: boolean;
  auto_create_pool?: boolean;
  deadline_at?: string | null;
  remind_before_minutes?: number;
}

export interface CreatePoolInput {
  id?: string;
  name: string;
  color?: string;
  match_tags?: string[];
  match_keywords?: string[];
  sort_order?: number;
}

export interface UpdatePoolInput {
  id: string;
  name?: string;
  color?: string;
  match_tags?: string[];
  match_keywords?: string[];
  sort_order?: number;
}

export interface DailySnapshot {
  id: string;
  snapshot_date: string;
  total_count: number;
  completed_count: number;
  overdue_count: number;
  payload_json: string;
  ai_summary: string;
  created_at: string;
}

export interface SnapshotTriggerResult {
  snapshot: DailySnapshot;
  created: boolean;
  cleaned_done_count: number;
}

export interface PoolSummaryStat {
  pool_id: string;
  pool_name: string;
  todo_count: number;
  done_count: number;
  overdue_count: number;
}

export interface DailySummaryContext {
  date: string;
  generated_at: string;
  total_active: number;
  completed_today: TaskWithScore[];
  created_today: TaskWithScore[];
  due_today: TaskWithScore[];
  overdue: TaskWithScore[];
  high_priority_stalled: TaskWithScore[];
  pool_stats: PoolSummaryStat[];
}

export interface DeadlineAlert {
  task: TaskWithScore;
  stage: 'overdue' | 'imminent' | 'upcoming';
  minutes_delta: number;
}

export interface DeadlineAlertsResult {
  generated_at: string;
  within_hours: number;
  overdue_count: number;
  upcoming_count: number;
  alerts: DeadlineAlert[];
}

export interface RuntimeInfo {
  version: string;
  db_path: string;
  api_url: string;
  mcp_http_default_url: string;
  journal_mode: string;
}
