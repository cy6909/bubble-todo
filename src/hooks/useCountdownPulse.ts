import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PulseStage, ReminderPulseConfig, TaskWithScore } from '../types';
import {
  DEFAULT_REMINDER_PULSE_CONFIG,
  evaluateTaskPulseSchedule,
  isStageEscalation,
} from '../lib/reminderPulse';

export interface ActivePulse {
  stage: PulseStage;
  seq: number;
}

interface TrackedTaskPulse {
  deadlineKey: string;
  lastStage: PulseStage;
  lastPulseAt: number;
}

const PULSE_DURATION_MS = 2800;

/**
 * Single lightweight scheduler for non-intrusive deadline visual pulse reminders.
 * - Zero timers running when disabled or no active tasks have deadlines.
 * - Automatically prunes completed, deleted, or rescheduled tasks (zero memory leak).
 * - Exposes `triggerPreviewPulse` so Settings can demonstrate orbit / breathe effects live.
 */
export function useCountdownPulse(
  tasks: TaskWithScore[],
  config: ReminderPulseConfig = DEFAULT_REMINDER_PULSE_CONFIG
) {
  const [activePulses, setActivePulses] = useState<Record<string, ActivePulse>>({});
  const [liveNowMs, setLiveNowMs] = useState<number>(() => Date.now());

  const trackedRef = useRef<Map<string, TrackedTaskPulse>>(new Map());
  const clearTimersRef = useRef<Map<string, number>>(new Map());
  const seqRef = useRef(0);
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;

  const hasActiveDeadlines = useMemo(
    () => config.enabled && tasks.some((t) => t.status === 'todo' && Boolean(t.deadline_at)),
    [config.enabled, tasks]
  );

  const firePulseForTask = useCallback((taskId: string, stage: PulseStage) => {
    seqRef.current += 1;
    const seq = seqRef.current;

    setActivePulses((prev) => ({
      ...prev,
      [taskId]: { stage, seq },
    }));

    const existingTimer = clearTimersRef.current.get(taskId);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
    }
    const timer = window.setTimeout(() => {
      clearTimersRef.current.delete(taskId);
      setActivePulses((prev) => {
        if (!prev[taskId] || prev[taskId].seq !== seq) return prev;
        const copy = { ...prev };
        delete copy[taskId];
        return copy;
      });
    }, PULSE_DURATION_MS);
    clearTimersRef.current.set(taskId, timer);
  }, []);

  /** Trigger a 2.8s preview pulse across up to 2 active tasks (for Settings preview button). */
  const triggerPreviewPulse = useCallback(
    (stage: PulseStage = 'stage2') => {
      const candidates = tasksRef.current.filter((t) => t.status === 'todo').slice(0, 2);
      for (const t of candidates) {
        firePulseForTask(t.id, stage);
      }
    },
    [firePulseForTask]
  );

  useEffect(() => {
    if (!hasActiveDeadlines) {
      trackedRef.current.clear();
      return;
    }

    const tick = () => {
      const nowMs = Date.now();
      const activeIds = new Set<string>();
      let needsSecondPrecision = false;

      for (const task of tasksRef.current) {
        if (task.status !== 'todo' || !task.deadline_at) continue;
        const schedule = evaluateTaskPulseSchedule(task, nowMs, config);
        if (!schedule) continue;

        activeIds.add(task.id);
        if (schedule.secondsLeft <= 5 * 60) {
          needsSecondPrecision = true;
        }

        const deadlineKey = task.deadline_at;
        const prev = trackedRef.current.get(task.id);

        if (!prev || prev.deadlineKey !== deadlineKey) {
          // Task just entered reminder window or deadline was updated -> trigger immediately
          trackedRef.current.set(task.id, {
            deadlineKey,
            lastStage: schedule.stage,
            lastPulseAt: nowMs,
          });
          firePulseForTask(task.id, schedule.stage);
        } else {
          const escalated = isStageEscalation(prev.lastStage, schedule.stage);
          const dueForNext = nowMs - prev.lastPulseAt >= schedule.intervalSec * 1000;
          if (escalated || dueForNext) {
            trackedRef.current.set(task.id, {
              deadlineKey,
              lastStage: schedule.stage,
              lastPulseAt: nowMs,
            });
            firePulseForTask(task.id, schedule.stage);
          } else if (prev.lastStage !== schedule.stage) {
            trackedRef.current.set(task.id, {
              ...prev,
              lastStage: schedule.stage,
            });
          }
        }
      }

      // Prune completed / deleted / rescheduled tasks so Map never leaks
      for (const id of Array.from(trackedRef.current.keys())) {
        if (!activeIds.has(id)) {
          trackedRef.current.delete(id);
        }
      }

      // Update live countdown clock smoothly when tasks are in final 5 minutes (or every 15s otherwise)
      if (needsSecondPrecision || Math.floor(nowMs / 1000) % 15 === 0) {
        setLiveNowMs(nowMs);
      }
    };

    tick();
    const interval = window.setInterval(tick, 1000);
    return () => {
      window.clearInterval(interval);
    };
  }, [config, firePulseForTask, hasActiveDeadlines]);

  // Clear all pending pulse cleanup timers on unmount
  useEffect(() => {
    const timers = clearTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  return {
    activePulses,
    liveNowMs,
    triggerPreviewPulse,
  };
}
