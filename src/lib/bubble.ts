import type { BubbleTier, TaskWithScore, VisibilityMode } from '../types';
import { parseIsoDate } from './time';

/**
 * Compute rendered card opacity (single-source opacity on solid opaque card fills).
 * - Active / Ambient mode at baseAlpha === 1.0 (100% 完全不透明): crystal-clear solid readability
 * - Active / Ambient mode at baseAlpha < 1.0: pure CardOpacity * BaseAlpha (no double-alpha washout)
 * - Deep-Hidden mode: ultra-ghostly translucent until mouse hovers (which immediately restores ambient + highlights pointed card at 1.0)
 * - Completed cards recede to bottom (~32%) and recover to 92% on hover
 */
export function computeRenderedOpacity(
  cardOpacity: number,
  tier: BubbleTier,
  baseAlpha: number,
  isHovered: boolean,
  isExpanded: boolean,
  visibilityMode: VisibilityMode = 'active',
  deepHideOpacity = 0.24
): number {
  if (isExpanded) {
    return 1;
  }

  const safeBase = Math.min(1, Math.max(0.3, baseAlpha));

  // Hover highlight: pointed card in Ambient / Deep-Hidden jumps to full 100% clarity
  if (isHovered) {
    if (tier === 'done') {
      return 0.92;
    }
    if (visibilityMode !== 'active') {
      return 1;
    }
    return Math.min(1, Math.max(cardOpacity, 0.96) * Math.max(safeBase, 0.95));
  }

  // Deep-hidden ghost mode (unhovered)
  if (visibilityMode === 'deep-hidden') {
    const ghost = Math.min(0.55, Math.max(0.1, deepHideOpacity));
    const val = cardOpacity * safeBase * ghost;
    return Number(Math.min(0.45, Math.max(tier === 'done' ? 0.08 : 0.12, val)).toFixed(3));
  }

  // Explicit 100% fully opaque mode: crisp readability over any busy background while keeping subtle visual hierarchy
  if (safeBase >= 0.99) {
    if (tier === 'done') return 0.48;
    if (tier === 'critical') return 1;
    if (tier === 'high') return 0.97;
    return 0.93;
  }

  // Dynamic opacity stratified by priority / urgency / deadline / done
  if (tier === 'done') {
    return Number(Math.max(0.22, cardOpacity * safeBase).toFixed(3));
  }
  return Number(Math.min(1, Math.max(0.3, cardOpacity * safeBase)).toFixed(3));
}

/**
 * Frontend mirror of Rust Bubble Score calculation (used for instant optimistic UI & score-tick refresh).
 */
export function rescoreTask(task: TaskWithScore, now: Date = new Date()): TaskWithScore {
  const dl = parseIsoDate(task.deadline_at);
  const secondsUntil = dl ? Math.floor((dl.getTime() - now.getTime()) / 1000) : null;

  if (task.status === 'done') {
    return {
      ...task,
      bubble_score: -1000,
      card_opacity: 0.32,
      tier: 'done',
      is_overdue: false,
      seconds_until_deadline: secondsUntil,
    };
  }

  const wPriority =
    task.priority === 'P0' ? 40 : task.priority === 'P1' ? 26 : task.priority === 'P2' ? 14 : 6;
  const wUrgency = task.urgency === 'high' ? 30 : task.urgency === 'medium' ? 16 : 6;

  let wDeadline = 0;
  let isOverdue = false;
  let isImminent = false;

  if (secondsUntil !== null) {
    if (secondsUntil <= 0) {
      wDeadline = 45;
      isOverdue = true;
      isImminent = true;
    } else if (secondsUntil <= 2 * 3600) {
      wDeadline = 36;
      isImminent = true;
    } else if (secondsUntil <= 6 * 3600) {
      wDeadline = 26;
    } else if (secondsUntil <= 24 * 3600) {
      wDeadline = 16;
    } else if (secondsUntil <= 72 * 3600) {
      wDeadline = 8;
    } else {
      wDeadline = 2;
    }
  }

  const score = wPriority + wUrgency + wDeadline;
  let tier: BubbleTier;
  let cardOpacity: number;

  if (isOverdue || isImminent || (task.priority === 'P0' && task.urgency === 'high') || score >= 70) {
    const ratio = Math.min(1, Math.max(0, (score - 70) / 45));
    tier = 'critical';
    cardOpacity = 0.97 + ratio * 0.03;
  } else if (task.priority === 'P0' || task.priority === 'P1' || task.urgency === 'high' || score >= 42) {
    const ratio = Math.min(1, Math.max(0, (score - 42) / 28));
    tier = 'high';
    cardOpacity = 0.88 + ratio * 0.06;
  } else {
    const ratio = Math.min(1, Math.max(0, (score - 12) / 30));
    tier = 'normal';
    cardOpacity = 0.7 + ratio * 0.14;
  }

  return {
    ...task,
    bubble_score: Math.round(score * 100) / 100,
    card_opacity: Math.round(cardOpacity * 1000) / 1000,
    tier,
    is_overdue: isOverdue,
    seconds_until_deadline: secondsUntil,
  };
}

export function sortTasksByBubble(tasks: TaskWithScore[]): TaskWithScore[] {
  return [...tasks].sort((a, b) => {
    const aDone = a.status === 'done';
    const bDone = b.status === 'done';
    if (aDone !== bDone) return aDone ? 1 : -1;
    if (aDone && bDone) {
      return (b.completed_at ?? '').localeCompare(a.completed_at ?? '');
    }
    if (b.bubble_score !== a.bubble_score) return b.bubble_score - a.bubble_score;
    if (a.seconds_until_deadline !== null && b.seconds_until_deadline !== null) {
      return a.seconds_until_deadline - b.seconds_until_deadline;
    }
    if (a.seconds_until_deadline !== null) return -1;
    if (b.seconds_until_deadline !== null) return 1;
    return a.created_at.localeCompare(b.created_at);
  });
}
