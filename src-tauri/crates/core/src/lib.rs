pub mod db;
pub mod models;
pub mod pooling;
pub mod scoring;
pub mod snapshots;

pub use db::{default_db_path, CoreError, CoreResult, Database};
pub use models::*;
pub use pooling::resolve_pool_id;
pub use scoring::{parse_deadline, score_task, sort_scored_tasks};

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{Duration, Local};

    #[test]
    fn test_default_pools_and_auto_pooling() {
        let db = Database::open_in_memory().unwrap();
        let pools = db.list_pools().unwrap();
        assert_eq!(pools.len(), 4);
        assert_eq!(pools[0].id, "work");
        assert_eq!(pools[1].id, "dev");
        assert_eq!(pools[2].id, "personal");
        assert_eq!(pools[3].id, "inbox");

        let now = Local::now();
        // Match by tag
        let t1 = db
            .create_task(
                CreateTaskInput {
                    title: "整理季度目标".into(),
                    tags: Some(vec!["工作".into()]),
                    ..Default::default()
                },
                now,
            )
            .unwrap();
        assert_eq!(t1.task.pool_id.as_deref(), Some("work"));

        // Match by keyword
        let t2 = db
            .create_task(
                CreateTaskInput {
                    title: "排查服务压力测试崩溃日志".into(),
                    ..Default::default()
                },
                now,
            )
            .unwrap();
        assert_eq!(t2.task.pool_id.as_deref(), Some("dev"));

        // Fallback to Inbox
        let t3 = db
            .create_task(
                CreateTaskInput {
                    title: "随便记个灵感".into(),
                    ..Default::default()
                },
                now,
            )
            .unwrap();
        assert_eq!(t3.task.pool_id.as_deref(), Some("inbox"));

        // Manual pool lock is preserved even when title/tags update
        let moved = db
            .update_task(
                UpdateTaskInput {
                    id: t3.task.id.clone(),
                    pool_id: Some("personal".into()),
                    manual_pool: Some(true),
                    ..Default::default()
                },
                now,
            )
            .unwrap();
        assert_eq!(moved.task.pool_id.as_deref(), Some("personal"));
        assert!(moved.task.manual_pool);

        let updated = db
            .update_task(
                UpdateTaskInput {
                    id: t3.task.id.clone(),
                    title: Some("排查网关超时".into()),
                    tags: Some(vec!["工作".into()]),
                    ..Default::default()
                },
                now,
            )
            .unwrap();
        assert_eq!(updated.task.pool_id.as_deref(), Some("personal"));
        assert!(updated.task.manual_pool);
    }

    #[test]
    fn test_bubble_score_ordering_and_opacity_tiers() {
        let db = Database::open_in_memory().unwrap();
        let now = Local::now();

        let overdue = db
            .create_task(
                CreateTaskInput {
                    title: "逾期任务".into(),
                    priority: Some("P2".into()),
                    urgency: Some("medium".into()),
                    deadline_at: Some((now - Duration::minutes(10)).to_rfc3339()),
                    ..Default::default()
                },
                now,
            )
            .unwrap();

        let p0_high = db
            .create_task(
                CreateTaskInput {
                    title: "P0 紧急任务".into(),
                    priority: Some("P0".into()),
                    urgency: Some("high".into()),
                    deadline_at: Some((now + Duration::hours(1)).to_rfc3339()),
                    ..Default::default()
                },
                now,
            )
            .unwrap();

        let p1_med = db
            .create_task(
                CreateTaskInput {
                    title: "P1 普通任务".into(),
                    priority: Some("P1".into()),
                    urgency: Some("medium".into()),
                    ..Default::default()
                },
                now,
            )
            .unwrap();

        let p3_low = db
            .create_task(
                CreateTaskInput {
                    title: "P3 低优任务".into(),
                    priority: Some("P3".into()),
                    urgency: Some("low".into()),
                    ..Default::default()
                },
                now,
            )
            .unwrap();

        let done_task = db
            .create_task(
                CreateTaskInput {
                    title: "已完成高优任务".into(),
                    priority: Some("P0".into()),
                    urgency: Some("high".into()),
                    ..Default::default()
                },
                now,
            )
            .unwrap();
        db.complete_task(&done_task.task.id, true, now).unwrap();

        assert_eq!(overdue.tier, "critical");
        assert!(overdue.card_opacity >= 0.97);
        assert_eq!(p0_high.tier, "critical");
        assert!(p0_high.card_opacity >= 0.97);
        assert_eq!(p1_med.tier, "high");
        assert!(p1_med.card_opacity >= 0.88 && p1_med.card_opacity <= 0.94);
        assert_eq!(p3_low.tier, "normal");
        assert!(p3_low.card_opacity >= 0.70 && p3_low.card_opacity <= 0.84);

        let listed = db.list_tasks(&TaskFilter::default(), now).unwrap();
        assert_eq!(listed.len(), 5);
        // P0 high due in 1h (40+30+36=106) > overdue P2 med (14+16+45=75) > P1 med (42) > P3 low (12) > Done (-1000)
        assert_eq!(listed[0].task.id, p0_high.task.id);
        assert_eq!(listed[1].task.id, overdue.task.id);
        assert_eq!(listed[2].task.id, p1_med.task.id);
        assert_eq!(listed[3].task.id, p3_low.task.id);
        assert_eq!(listed[4].task.id, done_task.task.id);
        assert_eq!(listed[4].tier, "done");
        assert!((listed[4].card_opacity - 0.32).abs() < 1e-6);
    }

    #[test]
    fn test_auto_create_new_pool_for_unknown_tag() {
        let db = Database::open_in_memory().unwrap();
        let now = Local::now();

        // Title contains "网关" (a keyword of "work"), BUT user explicitly tagged a brand-new category "#学习"
        let created = db
            .create_task(
                CreateTaskInput {
                    title: "阅读网关内核源码".into(),
                    tags: Some(vec!["学习".into()]),
                    auto_create_pool: Some(true),
                    ..Default::default()
                },
                now,
            )
            .unwrap();

        let pools = db.list_pools().unwrap();
        assert_eq!(pools.len(), 5);
        let study_pool = pools.iter().find(|p| p.name == "学习").expect("New pool 学习 created");
        assert_eq!(created.task.pool_id.as_deref(), Some(study_pool.id.as_str()));

        // A second task with `#学习` reuses the same pool instead of creating a duplicate
        let created2 = db
            .create_task(
                CreateTaskInput {
                    title: "整理学习笔记".into(),
                    tags: Some(vec!["学习".into()]),
                    auto_create_pool: Some(true),
                    ..Default::default()
                },
                now,
            )
            .unwrap();
        assert_eq!(db.list_pools().unwrap().len(), 5);
        assert_eq!(created2.task.pool_id.as_deref(), Some(study_pool.id.as_str()));
    }

    #[test]
    fn test_snapshot_atomic_cleanup_idempotency_and_missed_day() {
        let db = Database::open_in_memory().unwrap();
        let now = Local::now();
        let yesterday = now - Duration::days(1);

        // Task created yesterday and already done
        let t_old_done = db
            .create_task(
                CreateTaskInput {
                    title: "昨日已完成".into(),
                    ..Default::default()
                },
                yesterday,
            )
            .unwrap();
        db.complete_task(&t_old_done.task.id, true, yesterday).unwrap();

        // Task completed just 10 minutes ago
        let t_recent_done = db
            .create_task(
                CreateTaskInput {
                    title: "刚刚完成".into(),
                    ..Default::default()
                },
                now,
            )
            .unwrap();
        db.complete_task(&t_recent_done.task.id, true, now - Duration::minutes(10))
            .unwrap();

        // Active todo task
        let t_todo = db
            .create_task(
                CreateTaskInput {
                    title: "进行中任务".into(),
                    ..Default::default()
                },
                now,
            )
            .unwrap();

        // Keep recent done 2 hours -> should clean t_old_done, preserve t_recent_done & t_todo
        let snap1 = db
            .take_snapshot("2026-12-08", true, 2, false, now)
            .unwrap();
        assert!(snap1.created);
        assert_eq!(snap1.snapshot.total_count, 3);
        assert_eq!(snap1.snapshot.completed_count, 2);
        assert_eq!(snap1.cleaned_done_count, 1);

        let remaining = db.list_tasks(&TaskFilter::default(), now).unwrap();
        assert_eq!(remaining.len(), 2);
        assert!(remaining.iter().any(|t| t.task.id == t_recent_done.task.id));
        assert!(remaining.iter().any(|t| t.task.id == t_todo.task.id));

        // Idempotent second call for same date does not recreate or clean again
        let snap1_again = db
            .take_snapshot("2026-12-08", true, 0, false, now)
            .unwrap();
        assert!(!snap1_again.created);
        assert_eq!(snap1_again.cleaned_done_count, 0);

        // Force overwrite with keep_recent_done_hours=0 cleans t_recent_done
        let snap2 = db
            .take_snapshot("2026-12-09", true, 0, true, now)
            .unwrap();
        assert!(snap2.created);
        assert_eq!(snap2.cleaned_done_count, 1);

        let final_tasks = db.list_tasks(&TaskFilter::default(), now).unwrap();
        assert_eq!(final_tasks.len(), 1);
        assert_eq!(final_tasks[0].task.id, t_todo.task.id);

        // Should include migrated snapshot restore + date filter test below
        let history = db.list_snapshots(Some("2026-12-08"), Some("2026-12-09"), 10).unwrap();
        assert_eq!(history.len(), 2);

        // Date filter should match created_at / completed_at / deadline_at in local YYYY-MM-DD
        let today_str = now.format("%Y-%m-%d").to_string();
        let today_list = db
            .list_tasks(
                &TaskFilter {
                    date: Some(today_str),
                    ..Default::default()
                },
                now,
            )
            .unwrap();
        assert_eq!(today_list.len(), 1);
        assert_eq!(today_list[0].task.id, t_todo.task.id);
    }

    #[test]
    fn test_reminder_deduplication() {
        let db = Database::open_in_memory().unwrap();
        let now = Local::now();

        let t = db
            .create_task(
                CreateTaskInput {
                    title: "20分钟后开会".into(),
                    deadline_at: Some((now + Duration::minutes(20)).to_rfc3339()),
                    remind_before_minutes: Some(30),
                    ..Default::default()
                },
                now,
            )
            .unwrap();

        let first = db.poll_and_mark_reminders(now).unwrap();
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].task_id, t.task.id);
        assert_eq!(first[0].stage, "before");

        // Polling again returns empty (deduplicated)
        let second = db.poll_and_mark_reminders(now).unwrap();
        assert!(second.is_empty());

        // Reaching overdue triggers 'overdue' stage once
        let later = db.poll_and_mark_reminders(now + Duration::minutes(30)).unwrap();
        assert_eq!(later.len(), 1);
        assert_eq!(later[0].stage, "overdue");
    }

    #[test]
    fn test_reminder_pulse_settings_persistence() {
        let db = Database::open_in_memory().unwrap();
        let def = db.get_settings().unwrap();
        assert!(def.reminder_pulse.enabled);
        assert_eq!(def.reminder_pulse.effect_style, "orbit");
        assert_eq!(def.reminder_pulse.start_minutes_p0, 30);
        assert_eq!(def.reminder_pulse.early_interval_sec, 300);
        assert_eq!(def.reminder_pulse.stage1_minutes, 10);
        assert_eq!(def.reminder_pulse.stage1_interval_sec, 60);
        assert_eq!(def.reminder_pulse.stage2_minutes, 5);
        assert_eq!(def.reminder_pulse.stage2_interval_sec, 30);
        assert_eq!(def.reminder_pulse.stage3_minutes, 1);
        assert_eq!(def.reminder_pulse.stage3_interval_sec, 10);
        assert_eq!(def.reminder_pulse.overdue_interval_sec, 60);

        let mut custom = def.reminder_pulse.clone();
        custom.effect_style = "breathe".to_string();
        custom.start_minutes_p0 = 45;
        custom.stage3_interval_sec = 8;

        let updated = db
            .update_settings(UpdateSettingsInput {
                reminder_pulse: Some(custom.clone()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(updated.reminder_pulse, custom);
    }

    #[test]
    fn test_close_action_and_autostart_settings_persistence() {
        let db = Database::open_in_memory().unwrap();
        let def = db.get_settings().unwrap();
        assert_eq!(def.close_action, "ask");
        assert!(!def.auto_start);

        let u1 = db
            .update_settings(UpdateSettingsInput {
                close_action: Some("tray".into()),
                auto_start: Some(true),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(u1.close_action, "tray");
        assert!(u1.auto_start);

        let u2 = db
            .update_settings(UpdateSettingsInput {
                close_action: Some("quit".into()),
                auto_start: Some(false),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(u2.close_action, "quit");
        assert!(!u2.auto_start);

        let invalid = db.update_settings(UpdateSettingsInput {
            close_action: Some("bogus".into()),
            ..Default::default()
        });
        assert!(invalid.is_err());
    }

    #[test]
    fn test_assignee_default_autocreate_and_lan_settings() {
        let db = Database::open_in_memory().unwrap();
        let now = Local::now();

        // Default self assignee exists
        let init_people = db.list_assignees().unwrap();
        assert_eq!(init_people.len(), 1);
        assert_eq!(init_people[0].name, DEFAULT_ASSIGNEE);
        assert!(init_people[0].is_self);

        // Task without explicit assignee defaults to "自己"
        let t_self = db
            .create_task(
                CreateTaskInput {
                    title: "写周报".into(),
                    ..Default::default()
                },
                now,
            )
            .unwrap();
        assert_eq!(t_self.task.assignee, DEFAULT_ASSIGNEE);

        // Task with unknown assignee auto-creates a new assignee record
        let t_peer = db
            .create_task(
                CreateTaskInput {
                    title: "联调登录接口".into(),
                    assignee: Some("&张三".into()),
                    ..Default::default()
                },
                now,
            )
            .unwrap();
        assert_eq!(t_peer.task.assignee, "张三");

        let people_after = db.list_assignees().unwrap();
        assert_eq!(people_after.len(), 2);
        assert!(people_after.iter().any(|a| a.name == "张三" && !a.is_self));

        // Filter by assignee
        let only_zs = db
            .list_tasks(
                &TaskFilter {
                    assignee: Some("张三".into()),
                    ..Default::default()
                },
                now,
            )
            .unwrap();
        assert_eq!(only_zs.len(), 1);
        assert_eq!(only_zs[0].task.id, t_peer.task.id);

        // LAN settings + per-peer display alias persistence (actual value stays untouched)
        let mut settings = db.get_settings().unwrap();
        assert!(!settings.lan.node_id.is_empty());
        assert_eq!(settings.lan.pair_code.len(), 6);

        let mut peer_aliases = std::collections::BTreeMap::new();
        peer_aliases.insert("张三".to_string(), "后端张工".to_string());
        settings.lan.peers.push(LanPeerTab {
            id: "peer_1".into(),
            name: "前端小李".into(),
            host: "192.168.1.50".into(),
            port: 17892,
            pair_code: "123456".into(),
            peer_node_id: "node-abc".into(),
            peer_display_name: "小李".into(),
            self_display_alias: "前端李工".into(),
            assignee_display_mode: "both".into(),
            assignee_aliases: peer_aliases,
        });

        let saved = db
            .update_settings(UpdateSettingsInput {
                lan: Some(settings.lan.clone()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(saved.lan.peers.len(), 1);
        assert_eq!(saved.lan.peers[0].name, "前端小李");
        assert_eq!(saved.lan.peers[0].self_display_alias, "前端李工");
        assert_eq!(
            saved.lan.peers[0].assignee_aliases.get("张三").map(String::as_str),
            Some("后端张工")
        );

        // Colleagues floating sticky-note window persistence
        assert!(!saved.colleagues_window_open);
        assert!(saved.colleagues_window_bounds.is_none());
        let with_win = db
            .update_settings(UpdateSettingsInput {
                colleagues_window_open: Some(true),
                colleagues_window_bounds: Some(WindowBounds {
                    x: 920,
                    y: 120,
                    width: 540,
                    height: 620,
                }),
                ..Default::default()
            })
            .unwrap();
        assert!(with_win.colleagues_window_open);
        let cwb = with_win.colleagues_window_bounds.unwrap();
        assert_eq!((cwb.x, cwb.y, cwb.width, cwb.height), (920, 120, 540, 620));
    }
}
