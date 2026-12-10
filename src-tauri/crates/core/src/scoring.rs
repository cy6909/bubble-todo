use chrono::{DateTime, Local, NaiveDateTime, TimeZone};
use crate::models::{Task, TaskWithScore};

/// Parse ISO-8601 deadline string (supports RFC3339 with offset, `YYYY-MM-DDTHH:MM:SS`, or `YYYY-MM-DD HH:MM:SS`).
pub fn parse_deadline(raw: &str) -> Option<DateTime<Local>> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
        return Some(dt.with_timezone(&Local));
    }
    for fmt in [
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%dT%H:%M",
        "%Y-%m-%d %H:%M",
        "%Y-%m-%d",
    ] {
        if let Ok(naive) = NaiveDateTime::parse_from_str(s, fmt) {
            if let Some(local) = Local.from_local_datetime(&naive).earliest() {
                return Some(local);
            }
        }
    }
    if let Ok(date) = chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d") {
        let naive = date.and_hms_opt(23, 59, 59)?;
        return Local.from_local_datetime(&naive).earliest();
    }
    None
}

pub fn normalize_priority(raw: Option<&str>) -> String {
    match raw.unwrap_or("P2").trim().to_ascii_uppercase().as_str() {
        "P0" => "P0".to_string(),
        "P1" => "P1".to_string(),
        "P2" => "P2".to_string(),
        "P3" => "P3".to_string(),
        _ => "P2".to_string(),
    }
}

pub fn normalize_urgency(raw: Option<&str>) -> String {
    match raw.unwrap_or("medium").trim().to_ascii_lowercase().as_str() {
        "high" | "高" | "紧急" | "急" => "high".to_string(),
        "low" | "低" => "low".to_string(),
        _ => "medium".to_string(),
    }
}

pub fn normalize_status(raw: Option<&str>) -> String {
    match raw.unwrap_or("todo").trim().to_ascii_lowercase().as_str() {
        "done" | "completed" | "已完成" => "done".to_string(),
        _ => "todo".to_string(),
    }
}

/// Compute Bubble Score = W_priority + W_urgency + W_deadline and map to CardOpacity & visual tier.
pub fn score_task(task: Task, now: DateTime<Local>) -> TaskWithScore {
    let seconds_until = task
        .deadline_at
        .as_deref()
        .and_then(parse_deadline)
        .map(|dl| (dl - now).num_seconds());

    if task.status == "done" {
        return TaskWithScore {
            task,
            bubble_score: -1000.0,
            card_opacity: 0.32,
            tier: "done".to_string(),
            is_overdue: false,
            seconds_until_deadline: seconds_until,
        };
    }

    let w_priority: f64 = match task.priority.as_str() {
        "P0" => 40.0,
        "P1" => 26.0,
        "P2" => 14.0,
        "P3" => 6.0,
        _ => 14.0,
    };

    let w_urgency: f64 = match task.urgency.as_str() {
        "high" => 30.0,
        "medium" => 16.0,
        "low" => 6.0,
        _ => 16.0,
    };

    let (w_deadline, is_overdue, is_imminent): (f64, bool, bool) = match seconds_until {
        None => (0.0, false, false),
        Some(secs) if secs <= 0 => (45.0, true, true),
        Some(secs) if secs <= 2 * 3600 => (36.0, false, true),
        Some(secs) if secs <= 6 * 3600 => (26.0, false, false),
        Some(secs) if secs <= 24 * 3600 => (16.0, false, false),
        Some(secs) if secs <= 72 * 3600 => (8.0, false, false),
        Some(_) => (2.0, false, false),
    };

    let score = w_priority + w_urgency + w_deadline;

    // Tier & CardOpacity mapping (single-source opacity on solid card backgrounds — clear & well-stratified):
    // - Critical (overdue / imminent <=2h / P0+high / score >= 70): 97%~100%
    // - High (P0 / P1 / urgency=high / score >= 42): 88%~94%
    // - Normal (P2 / P3 / lower): 70%~84% (default P2+medium is ~80%, clear and never washed-out; P3+low recedes to 70%)
    let (tier, opacity) = if is_overdue || is_imminent || (task.priority == "P0" && task.urgency == "high") || score >= 70.0 {
        let ratio = ((score - 70.0).clamp(0.0, 45.0)) / 45.0;
        ("critical", 0.97 + ratio * 0.03)
    } else if task.priority == "P0" || task.priority == "P1" || task.urgency == "high" || score >= 42.0 {
        let ratio = ((score - 42.0).clamp(0.0, 28.0)) / 28.0;
        ("high", 0.88 + ratio * 0.06)
    } else {
        let ratio = ((score - 12.0).clamp(0.0, 30.0)) / 30.0;
        ("normal", 0.70 + ratio * 0.14)
    };

    TaskWithScore {
        task,
        bubble_score: (score * 100.0).round() / 100.0,
        card_opacity: (opacity * 1000.0).round() / 1000.0,
        tier: tier.to_string(),
        is_overdue,
        seconds_until_deadline: seconds_until,
    }
}

/// Sort tasks descending by Bubble Score (active first, done sunk to bottom).
pub fn sort_scored_tasks(tasks: &mut [TaskWithScore]) {
    tasks.sort_by(|a, b| {
        let a_done = a.task.status == "done";
        let b_done = b.task.status == "done";
        if a_done != b_done {
            return a_done.cmp(&b_done); // todo (false) before done (true)
        }
        if a_done && b_done {
            // Done tasks: most recently completed at top of done section
            return b.task.completed_at.cmp(&a.task.completed_at)
                .then_with(|| b.task.updated_at.cmp(&a.task.updated_at));
        }
        b.bubble_score
            .partial_cmp(&a.bubble_score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| match (a.seconds_until_deadline, b.seconds_until_deadline) {
                (Some(sa), Some(sb)) => sa.cmp(&sb),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                (None, None) => std::cmp::Ordering::Equal,
            })
            .then_with(|| a.task.created_at.cmp(&b.task.created_at))
    });
}
