use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Pool {
    pub id: String,
    pub name: String,
    pub color: String,
    pub match_tags: Vec<String>,
    pub match_keywords: Vec<String>,
    pub sort_order: i32,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CreatePoolInput {
    pub id: Option<String>,
    pub name: String,
    pub color: Option<String>,
    pub match_tags: Option<Vec<String>>,
    pub match_keywords: Option<Vec<String>>,
    pub sort_order: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UpdatePoolInput {
    pub id: String,
    pub name: Option<String>,
    pub color: Option<String>,
    pub match_tags: Option<Vec<String>>,
    pub match_keywords: Option<Vec<String>>,
    pub sort_order: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Task {
    pub id: String,
    pub title: String,
    pub description: String,
    pub status: String, // "todo" | "done"
    pub priority: String, // "P0" | "P1" | "P2" | "P3"
    pub urgency: String, // "high" | "medium" | "low"
    pub tags: Vec<String>,
    pub pool_id: Option<String>,
    pub manual_pool: bool,
    pub deadline_at: Option<String>,
    pub remind_before_minutes: i32,
    pub completed_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TaskWithScore {
    #[serde(flatten)]
    pub task: Task,
    pub bubble_score: f64,
    pub card_opacity: f64,
    pub tier: String, // "critical" | "high" | "normal" | "done"
    pub is_overdue: bool,
    pub seconds_until_deadline: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CreateTaskInput {
    pub title: String,
    pub description: Option<String>,
    pub priority: Option<String>,
    pub urgency: Option<String>,
    pub tags: Option<Vec<String>>,
    pub pool_id: Option<String>,
    pub manual_pool: Option<bool>,
    /// When true and the first `#tag` does not match any existing pool, automatically create a new pool for it.
    #[serde(default)]
    pub auto_create_pool: Option<bool>,
    pub deadline_at: Option<String>,
    pub remind_before_minutes: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UpdateTaskInput {
    pub id: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub urgency: Option<String>,
    pub tags: Option<Vec<String>>,
    pub pool_id: Option<String>,
    pub manual_pool: Option<bool>,
    /// Use `Some(Some(val))` to set deadline, `Some(None)` to clear deadline, `None` to leave unchanged.
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub deadline_at: Option<Option<String>>,
    pub remind_before_minutes: Option<i32>,
}

fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Deserialize::deserialize(deserializer).map(Some)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TaskFilter {
    pub status: Option<String>,
    pub pool_id: Option<String>,
    pub tag: Option<String>,
    pub priority: Option<String>,
    pub urgency: Option<String>,
    pub overdue_only: Option<bool>,
    pub query: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DailySnapshot {
    pub id: String,
    pub snapshot_date: String, // YYYY-MM-DD
    pub total_count: i64,
    pub completed_count: i64,
    pub overdue_count: i64,
    pub payload_json: String,
    pub ai_summary: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotTriggerResult {
    pub snapshot: DailySnapshot,
    pub created: bool,
    pub cleaned_done_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WindowBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct ReminderPulseConfig {
    pub enabled: bool,
    pub effect_style: String, // "orbit" | "breathe"
    pub start_minutes_p0: u32,
    pub start_minutes_p1: u32,
    pub start_minutes_p2: u32,
    pub start_minutes_p3: u32,
    pub early_interval_sec: u32,
    pub stage1_minutes: u32,
    pub stage1_interval_sec: u32,
    pub stage2_minutes: u32,
    pub stage2_interval_sec: u32,
    pub stage3_minutes: u32,
    pub stage3_interval_sec: u32,
    pub overdue_interval_sec: u32,
}

impl Default for ReminderPulseConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            effect_style: "orbit".to_string(),
            start_minutes_p0: 30,
            start_minutes_p1: 20,
            start_minutes_p2: 15,
            start_minutes_p3: 10,
            early_interval_sec: 300, // 5 min
            stage1_minutes: 10,
            stage1_interval_sec: 60, // 1 min
            stage2_minutes: 5,
            stage2_interval_sec: 30, // 30 s
            stage3_minutes: 1,
            stage3_interval_sec: 10, // 10 s
            overdue_interval_sec: 60, // 1 min after overdue until handled
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppSettings {
    pub idle_hide_seconds: u32,
    pub deep_hide_seconds: u32,
    pub deep_hide_opacity: f64,
    pub base_opacity: f64,
    pub ambient_card_width: u32,
    pub snapshot_time: String, // "HH:MM"
    pub auto_clean_done: bool,
    pub keep_recent_done_hours: u32,
    pub theme_style: String, // "pastel-bubble" | "warm-dusk"
    pub always_on_top: bool,
    pub global_shortcut: String,
    pub min_column_width: u32,
    pub api_port: u16,
    pub close_action: String, // "ask" | "tray" | "quit"
    pub auto_start: bool,
    pub window_bounds: Option<WindowBounds>,
    pub reminder_pulse: ReminderPulseConfig,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            idle_hide_seconds: 5,
            deep_hide_seconds: 10,
            deep_hide_opacity: 0.24,
            base_opacity: 0.95,
            ambient_card_width: 230,
            snapshot_time: "23:55".to_string(),
            auto_clean_done: true,
            keep_recent_done_hours: 0,
            theme_style: "pastel-bubble".to_string(),
            always_on_top: true,
            global_shortcut: "Alt+Space".to_string(),
            min_column_width: 220,
            api_port: 17890,
            close_action: "ask".to_string(),
            auto_start: false,
            window_bounds: None,
            reminder_pulse: ReminderPulseConfig::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UpdateSettingsInput {
    pub idle_hide_seconds: Option<u32>,
    pub deep_hide_seconds: Option<u32>,
    pub deep_hide_opacity: Option<f64>,
    pub base_opacity: Option<f64>,
    pub ambient_card_width: Option<u32>,
    pub snapshot_time: Option<String>,
    pub auto_clean_done: Option<bool>,
    pub keep_recent_done_hours: Option<u32>,
    pub theme_style: Option<String>,
    pub always_on_top: Option<bool>,
    pub global_shortcut: Option<String>,
    pub min_column_width: Option<u32>,
    pub close_action: Option<String>,
    pub auto_start: Option<bool>,
    pub window_bounds: Option<WindowBounds>,
    pub reminder_pulse: Option<ReminderPulseConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PoolSummaryStat {
    pub pool_id: String,
    pub pool_name: String,
    pub todo_count: usize,
    pub done_count: usize,
    pub overdue_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DailySummaryContext {
    pub date: String,
    pub generated_at: String,
    pub total_active: usize,
    pub completed_today: Vec<TaskWithScore>,
    pub created_today: Vec<TaskWithScore>,
    pub due_today: Vec<TaskWithScore>,
    pub overdue: Vec<TaskWithScore>,
    pub high_priority_stalled: Vec<TaskWithScore>,
    pub pool_stats: Vec<PoolSummaryStat>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeadlineAlert {
    pub task: TaskWithScore,
    pub stage: String, // "overdue" | "imminent" | "upcoming"
    pub minutes_delta: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeadlineAlertsResult {
    pub generated_at: String,
    pub within_hours: f64,
    pub overdue_count: usize,
    pub upcoming_count: usize,
    pub alerts: Vec<DeadlineAlert>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PendingReminder {
    pub task_id: String,
    pub title: String,
    pub priority: String,
    pub deadline_at: String,
    pub stage: String, // "before" | "due" | "overdue"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BoardState {
    pub pools: Vec<Pool>,
    pub tasks: Vec<TaskWithScore>,
    pub settings: AppSettings,
}
