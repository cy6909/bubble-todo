import type { Priority, PulseStage, ReminderPulseConfig, TaskWithScore } from '../types';
import { parseIsoDate } from './time';

export const DEFAULT_REMINDER_PULSE_CONFIG: ReminderPulseConfig = {
  enabled: true,
  effect_style: 'orbit',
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
  overdue_interval_sec: 60, // 1 min after overdue until rescheduled or completed
};

export interface PulseScheduleInfo {
  stage: PulseStage;
  intervalSec: number;
  secondsLeft: number;
}

export function getLeadMinutesForPriority(
  priority: Priority,
  config: ReminderPulseConfig
): number {
  switch (priority) {
    case 'P0':
      return Math.max(1, config.start_minutes_p0);
    case 'P1':
      return Math.max(1, config.start_minutes_p1);
    case 'P2':
      return Math.max(1, config.start_minutes_p2);
    case 'P3':
    default:
      return Math.max(1, config.start_minutes_p3);
  }
}

/**
 * Evaluate which multi-stage visual reminder tier applies to a task at `nowMs`.
 * Applies uniformly to ANY active task (P0~P3) with a deadline:
 * - <= 0s (overdue): `overdue_interval_sec` (default 60s) until completed or deadline changed
 * - <= stage3_minutes (default 1m): `stage3_interval_sec` (default 10s)
 * - <= stage2_minutes (default 5m): `stage2_interval_sec` (default 30s)
 * - <= stage1_minutes (default 10m): `stage1_interval_sec` (default 60s)
 * - <= priority lead minutes (default P0=30m / P1=20m / P2=15m / P3=10m): `early_interval_sec` (default 300s)
 */
export function evaluateTaskPulseSchedule(
  task: Pick<TaskWithScore, 'status' | 'priority' | 'deadline_at'>,
  nowMs: number,
  config: ReminderPulseConfig = DEFAULT_REMINDER_PULSE_CONFIG
): PulseScheduleInfo | null {
  if (!config.enabled || task.status === 'done' || !task.deadline_at) {
    return null;
  }
  const dl = parseIsoDate(task.deadline_at);
  if (!dl) return null;

  const secondsLeft = Math.floor((dl.getTime() - nowMs) / 1000);
  if (secondsLeft <= 0) {
    return {
      stage: 'overdue',
      intervalSec: Math.max(5, config.overdue_interval_sec),
      secondsLeft,
    };
  }

  const s3Sec = Math.max(1, config.stage3_minutes) * 60;
  const s2Sec = Math.max(s3Sec, config.stage2_minutes * 60);
  const s1Sec = Math.max(s2Sec, config.stage1_minutes * 60);
  const leadSec = getLeadMinutesForPriority(task.priority, config) * 60;

  // All tasks always honor the final escalation stages (<= stage1) once close to due,
  // plus priority-specific early warning if `leadSec > s1Sec`.
  if (secondsLeft <= s3Sec) {
    return {
      stage: 'stage3',
      intervalSec: Math.max(3, config.stage3_interval_sec),
      secondsLeft,
    };
  }
  if (secondsLeft <= s2Sec) {
    return {
      stage: 'stage2',
      intervalSec: Math.max(5, config.stage2_interval_sec),
      secondsLeft,
    };
  }
  if (secondsLeft <= s1Sec) {
    return {
      stage: 'stage1',
      intervalSec: Math.max(5, config.stage1_interval_sec),
      secondsLeft,
    };
  }
  if (secondsLeft <= leadSec) {
    return {
      stage: 'early',
      intervalSec: Math.max(10, config.early_interval_sec),
      secondsLeft,
    };
  }

  return null;
}

const STAGE_RANK: Record<PulseStage, number> = {
  early: 1,
  stage1: 2,
  stage2: 3,
  stage3: 4,
  overdue: 5,
};

export function isStageEscalation(prev: PulseStage, next: PulseStage): boolean {
  return STAGE_RANK[next] > STAGE_RANK[prev];
}
