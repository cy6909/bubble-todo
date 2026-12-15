import { describe, expect, it } from 'vitest';
import {
  detectActiveTriggerToken,
  parseQuickInput,
  stripDueTriggerToken,
} from './dueParser';
import { computeRenderedOpacity, rescoreTask, sortTasksByBubble } from './bubble';
import {
  DEFAULT_REMINDER_PULSE_CONFIG,
  evaluateTaskPulseSchedule,
  isStageEscalation,
} from './reminderPulse';
import { resolveAssigneeDisplay } from './assignee';
import { buildColleagueColumns, countColleagueTodoTasks, isSelfAssignee } from './colleagues';
import {
  buildDateSummaryMap,
  buildTimelineDateKeys,
  filterTasksForDate,
  formatDayShortLabel,
  formatDefaultDeadlineForDate,
  getTaskDateKeys,
  shouldShowInMyTodos,
} from './dateView';
import type { AppSettings, TaskWithScore } from '../types';

describe('parseQuickInput (enhanced due: & due-)', () => {
  const now = new Date(2026, 11, 9, 14, 30, 0); // 2026-12-09 14:30:00

  it('parses tags, priority, urgency, and today bare time due:18:00', () => {
    const res = parseQuickInput('排查网关超时 #工作 !P0 @高 due:18:00', now);
    expect(res.cleanTitle).toBe('排查网关超时');
    expect(res.tags).toEqual(['工作']);
    expect(res.priority).toBe('P0');
    expect(res.urgency).toBe('high');
    expect(res.deadlineDisplay).toBe('2026-12-09 18:00:00');
    expect(res.isPastTodayTime).toBe(false);
  });

  it('supports space syntax `due 18:30`, compact `due:1830`, and exact seconds `due:18:30:45`', () => {
    expect(parseQuickInput('任务A due 18:30', now).deadlineDisplay).toBe('2026-12-09 18:30:00');
    expect(parseQuickInput('任务B due:1830', now).deadlineDisplay).toBe('2026-12-09 18:30:00');
    expect(parseQuickInput('任务C due:18:30:45', now).deadlineDisplay).toBe('2026-12-09 18:30:45');
  });

  it('flags past today time and provides one-click tomorrow shift suggestion', () => {
    const res = parseQuickInput('提交晨会纪要 due:09:30', now);
    expect(res.deadlineDisplay).toBe('2026-12-09 09:30:00');
    expect(res.isPastTodayTime).toBe(true);
    expect(res.tomorrowShiftDisplay).toBe('2026-12-10 09:30:00');
  });

  it('parses relative offsets and Chinese named days', () => {
    expect(parseQuickInput('喝水 due:+30m', now).deadlineDisplay).toBe('2026-12-09 15:00:00');
    expect(parseQuickInput('压测回归 due:+2h', now).deadlineDisplay).toBe('2026-12-09 16:30:00');
    expect(parseQuickInput('评审 due:明天10:00', now).deadlineDisplay).toBe('2026-12-10 10:00:00');
  });

  it('detects due- trigger and strips it cleanly after picking', () => {
    const res = parseQuickInput('排查网关超时 #工作 !P0 @高 due-', now);
    expect(res.hasDuePickerTrigger).toBe(true);
    expect(res.cleanTitle).toBe('排查网关超时');
    expect(stripDueTriggerToken('排查网关超时 #工作 due-')).toBe('排查网关超时 #工作');
  });
});

describe('Bubble Score & Opacity mapping', () => {
  const now = new Date(2026, 11, 9, 14, 30, 0);
  const mkTask = (over: Partial<TaskWithScore>): TaskWithScore => ({
    id: '1',
    title: 't',
    description: '',
    status: 'todo',
    priority: 'P2',
    urgency: 'medium',
    assignee: '自己',
    tags: [],
    pool_id: 'work',
    manual_pool: false,
    deadline_at: null,
    remind_before_minutes: 30,
    completed_at: null,
    created_at: '2026-12-09T10:00:00+08:00',
    updated_at: '2026-12-09T10:00:00+08:00',
    bubble_score: 0,
    card_opacity: 0.6,
    tier: 'normal',
    is_overdue: false,
    seconds_until_deadline: null,
    ...over,
  });

  it('ranks critical/overdue > P1 > P3 > done and maps opacity ranges correctly', () => {
    const critical = rescoreTask(
      mkTask({ id: 'crit', priority: 'P0', urgency: 'high', deadline_at: '2026-12-09T15:30:00+08:00' }),
      now
    );
    const medium = rescoreTask(mkTask({ id: 'med', priority: 'P1', urgency: 'medium' }), now);
    const low = rescoreTask(mkTask({ id: 'low', priority: 'P3', urgency: 'low' }), now);
    const done = rescoreTask(mkTask({ id: 'done', priority: 'P0', status: 'done' }), now);

    expect(critical.tier).toBe('critical');
    expect(critical.card_opacity).toBeGreaterThanOrEqual(0.97);
    expect(medium.tier).toBe('high');
    expect(medium.card_opacity).toBeGreaterThanOrEqual(0.88);
    expect(low.tier).toBe('normal');
    expect(low.card_opacity).toBeGreaterThanOrEqual(0.7);
    expect(low.card_opacity).toBeLessThanOrEqual(0.84);
    expect(done.tier).toBe('done');
    expect(done.card_opacity).toBe(0.32);

    const sorted = sortTasksByBubble([done, low, medium, critical]);
    expect(sorted.map((t) => t.id)).toEqual(['crit', 'med', 'low', 'done']);

    // Done card hover restores visibility to 92%
    expect(computeRenderedOpacity(0.32, 'done', 0.9, false, false, 'active')).toBeLessThan(0.35);
    expect(computeRenderedOpacity(0.32, 'done', 0.9, true, false, 'active')).toBe(0.92);

    // 100% fully opaque mode gives crisp solid visibility for all active cards
    expect(computeRenderedOpacity(0.75, 'normal', 1.0, false, false, 'active')).toBeGreaterThanOrEqual(0.93);
    expect(computeRenderedOpacity(0.98, 'critical', 1.0, false, false, 'active')).toBe(1);

    // Deep-hidden mode fades gently unhovered, and lights up to 1.0 when pointed
    const ghost = computeRenderedOpacity(0.8, 'normal', 0.95, false, false, 'deep-hidden', 0.24);
    expect(ghost).toBeLessThan(0.25);
    expect(computeRenderedOpacity(0.8, 'normal', 0.95, true, false, 'deep-hidden', 0.24)).toBe(1);
    expect(computeRenderedOpacity(0.8, 'normal', 0.95, true, false, 'ambient', 0.24)).toBe(1);
  });
});

describe('detectActiveTriggerToken (#, !, @ autocomplete)', () => {
  it('detects #, !, and @ triggers with query and caret range', () => {
    expect(detectActiveTriggerToken('排查超时 #', 6)).toEqual({
      kind: '#',
      query: '',
      start: 5,
      end: 6,
    });
    expect(detectActiveTriggerToken('排查超时 #学习', 8)).toEqual({
      kind: '#',
      query: '学习',
      start: 5,
      end: 8,
    });
    expect(detectActiveTriggerToken('排查超时 !p', 7)).toEqual({
      kind: '!',
      query: 'p',
      start: 5,
      end: 7,
    });
    expect(detectActiveTriggerToken('排查超时 @高', 7)).toEqual({
      kind: '@',
      query: '高',
      start: 5,
      end: 7,
    });
    expect(detectActiveTriggerToken('联调接口 &张', 7)).toEqual({
      kind: '&',
      query: '张',
      start: 5,
      end: 7,
    });
    expect(detectActiveTriggerToken('排查超时 #工作 ', 9)).toBeNull();
  });

  it('parses &assignee and owner:assignee without breaking standalone & in titles', () => {
    const res1 = parseQuickInput('联调登录接口 #研发排障 !P1 &张三 due:18:00', new Date(2026, 11, 15, 10, 0, 0));
    expect(res1.cleanTitle).toBe('联调登录接口');
    expect(res1.assignee).toBe('张三');
    expect(res1.tags).toEqual(['研发排障']);
    expect(res1.priority).toBe('P1');

    const res2 = parseQuickInput('核对发布文档 owner:李四', new Date(2026, 11, 15, 10, 0, 0));
    expect(res2.cleanTitle).toBe('核对发布文档');
    expect(res2.assignee).toBe('李四');

    // Standalone `&` surrounded by spaces stays part of the title!
    const res3 = parseQuickInput('准备礼物 & 纪念日计划 #个人', new Date(2026, 11, 15, 10, 0, 0));
    expect(res3.cleanTitle).toBe('准备礼物 & 纪念日计划');
    expect(res3.assignee).toBeNull();
  });
});

describe('resolveAssigneeDisplay (local & LAN peer perspective aliases)', () => {
  it('maps peer "自己" to colleague display alias without changing actual stored value', () => {
    const rAlias = resolveAssigneeDisplay('自己', {
      isPeerTab: true,
      peerSelfAlias: '前端-小李',
      displayMode: 'alias',
    });
    expect(rAlias.displayLabel).toBe('前端-小李');
    expect(rAlias.actualName).toBe('自己');
    expect(rAlias.isAliased).toBe(true);

    const rBoth = resolveAssigneeDisplay('自己', {
      isPeerTab: true,
      peerSelfAlias: '前端-小李',
      displayMode: 'both',
    });
    expect(rBoth.displayLabel).toBe('前端-小李 (自己)');
    expect(rBoth.actualName).toBe('自己');

    const rOrig = resolveAssigneeDisplay('自己', {
      isPeerTab: true,
      peerSelfAlias: '前端-小李',
      displayMode: 'original',
    });
    expect(rOrig.displayLabel).toBe('自己');
    expect(rOrig.actualName).toBe('自己');
  });

  it('applies custom per-peer aliases and detects tasks assigned to me', () => {
    const rCustom = resolveAssigneeDisplay('zhangsan', {
      isPeerTab: true,
      peerSelfAlias: '小李',
      peerAliases: { zhangsan: '后端张工' },
      displayMode: 'alias',
    });
    expect(rCustom.displayLabel).toBe('后端张工');
    expect(rCustom.actualName).toBe('zhangsan');

    const rMe = resolveAssigneeDisplay('小明', {
      isPeerTab: true,
      peerSelfAlias: '小李',
      displayMode: 'alias',
      myLanDisplayName: '小明',
    });
    expect(rMe.isAssignedToMe).toBe(true);
    expect(rMe.displayLabel).toBe('小明');
  });
});

describe('evaluateTaskPulseSchedule (multi-stage countdown pulse)', () => {
  const baseNow = new Date(2026, 11, 10, 10, 0, 0).getTime();
  const dueInSec = (sec: number) => new Date(baseNow + sec * 1000).toISOString();

  it('matches default escalation intervals across P0 and non-P0 tasks', () => {
    // P0: starts at 30m -> every 5m (300s)
    expect(
      evaluateTaskPulseSchedule({ status: 'todo', priority: 'P0', deadline_at: dueInSec(35 * 60) }, baseNow)
    ).toBeNull();
    expect(
      evaluateTaskPulseSchedule({ status: 'todo', priority: 'P0', deadline_at: dueInSec(25 * 60) }, baseNow)
    ).toMatchObject({ stage: 'early', intervalSec: 300 });

    // Any task <= 10m -> every 1m (60s)
    expect(
      evaluateTaskPulseSchedule({ status: 'todo', priority: 'P2', deadline_at: dueInSec(9 * 60) }, baseNow)
    ).toMatchObject({ stage: 'stage1', intervalSec: 60 });

    // Any task <= 5m -> every 30s
    expect(
      evaluateTaskPulseSchedule({ status: 'todo', priority: 'P3', deadline_at: dueInSec(4 * 60) }, baseNow)
    ).toMatchObject({ stage: 'stage2', intervalSec: 30 });

    // Any task <= 1m -> every 10s
    expect(
      evaluateTaskPulseSchedule({ status: 'todo', priority: 'P1', deadline_at: dueInSec(45) }, baseNow)
    ).toMatchObject({ stage: 'stage3', intervalSec: 10 });

    // Overdue -> recovers to every 1m (60s) until completed or rescheduled
    expect(
      evaluateTaskPulseSchedule({ status: 'todo', priority: 'P2', deadline_at: dueInSec(-90) }, baseNow)
    ).toMatchObject({ stage: 'overdue', intervalSec: 60 });

    // Completed task immediately stops pulsing
    expect(
      evaluateTaskPulseSchedule({ status: 'done', priority: 'P0', deadline_at: dueInSec(-90) }, baseNow)
    ).toBeNull();

    // Escalation order
    expect(isStageEscalation('early', 'stage1')).toBe(true);
    expect(isStageEscalation('stage3', 'overdue')).toBe(true);
    expect(isStageEscalation('overdue', 'stage1')).toBe(false);
  });

  it('honors custom thresholds, intervals, and disabled flag', () => {
    const custom = {
      ...DEFAULT_REMINDER_PULSE_CONFIG,
      start_minutes_p0: 45,
      early_interval_sec: 180,
      overdue_interval_sec: 45,
    };
    expect(
      evaluateTaskPulseSchedule({ status: 'todo', priority: 'P0', deadline_at: dueInSec(40 * 60) }, baseNow, custom)
    ).toMatchObject({ stage: 'early', intervalSec: 180 });
    expect(
      evaluateTaskPulseSchedule({ status: 'todo', priority: 'P0', deadline_at: dueInSec(-5) }, baseNow, custom)
    ).toMatchObject({ stage: 'overdue', intervalSec: 45 });
    expect(
      evaluateTaskPulseSchedule(
        { status: 'todo', priority: 'P0', deadline_at: dueInSec(30) },
        baseNow,
        { ...custom, enabled: false }
      )
    ).toBeNull();
  });
});

describe('Colleagues Sticky-Note Builder (Local &assignee + LAN Peers)', () => {
  const mkTask = (over: Partial<TaskWithScore>): TaskWithScore => ({
    id: 't1',
    title: '任务',
    description: '',
    status: 'todo',
    priority: 'P1',
    urgency: 'medium',
    assignee: '自己',
    tags: [],
    pool_id: 'work',
    manual_pool: false,
    deadline_at: null,
    remind_before_minutes: 30,
    completed_at: null,
    created_at: '2026-12-15T10:00:00+08:00',
    updated_at: '2026-12-15T10:00:00+08:00',
    bubble_score: 50,
    card_opacity: 0.9,
    tier: 'high',
    is_overdue: false,
    seconds_until_deadline: null,
    ...over,
  });

  const baseSettings: AppSettings = {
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
    assignee_aliases: { 张三: '张工（后端）' },
    lan: {
      enabled: true,
      node_id: 'node-me',
      display_name: '我',
      lan_port: 17892,
      discovery_port: 17893,
      pair_code: '123456',
      allow_write: false,
      peers: [
        {
          id: 'peer-1',
          name: '前端小王',
          host: '192.168.1.50',
          port: 17892,
          pair_code: '654321',
          peer_node_id: 'node-wang',
          peer_display_name: '小王',
          self_display_alias: '小王（前端）',
          assignee_display_mode: 'alias',
          assignee_aliases: {},
        },
      ],
    },
    window_bounds: null,
    colleagues_window_bounds: null,
    colleagues_window_open: false,
    reminder_pulse: DEFAULT_REMINDER_PULSE_CONFIG,
  };

  it('groups local non-self tasks per colleague with display-only aliases AND embeds LAN peer columns', () => {
    expect(isSelfAssignee('自己')).toBe(true);
    expect(isSelfAssignee('张三')).toBe(false);

    const localTasks = [
      mkTask({ id: 'self-1', title: '我的任务', assignee: '自己' }),
      mkTask({ id: 'c1', title: '核对接口文档', assignee: '张三' }),
      mkTask({ id: 'c2', title: '压测 SQL', assignee: '李四', status: 'done' }),
    ];
    const peerBoards = {
      'peer-1': {
        node_id: 'node-wang',
        display_name: '小王',
        allow_write: false,
        version: '0.4.0',
        pools: [],
        tasks: [mkTask({ id: 'p-t1', title: '重构登录页', assignee: '自己' })],
        assignees: [],
      },
    };

    const cols = buildColleagueColumns({
      localPools: [],
      localTasks,
      localAssignees: [
        { id: 'self', name: '自己', color: '#E88B73', is_self: true, created_at: '' },
        { id: 'a1', name: '张三', color: '#6CA6DF', is_self: false, created_at: '' },
      ],
      settings: baseSettings,
      peerBoards,
      peerMetaMap: {
        'peer-1': { online: true, allowWrite: false, loading: false, error: null },
      },
      searchQuery: '',
    });

    // Self task excluded; 2 local colleagues (张三, 李四) + 1 LAN peer (前端小王)
    expect(cols.map((c) => c.kind)).toEqual(['local', 'local', 'lan']);
    expect(cols[0].actualAssignee).toBe('张三');
    expect(cols[0].pool.name).toBe('张工（后端）'); // display-only alias applied!
    expect(cols[0].tasks[0].assignee).toBe('张三'); // actual stored value untouched!
    expect(cols[2].pool.name).toBe('前端小王');
    expect(cols[2].readOnly).toBe(true);
    expect(cols[2].tasks.length).toBe(1);

    // Count active (todo) tasks across local colleagues (1: 张三) + LAN peer (1: 重构登录页)
    expect(countColleagueTodoTasks(localTasks, peerBoards, baseSettings.lan.peers)).toBe(2);
  });
});

describe('Date View Utilities (dateView.ts)', () => {
  const mkDatedTask = (over: Partial<TaskWithScore>): TaskWithScore => ({
    id: 'dt-1',
    title: '历史任务',
    description: '',
    status: 'todo',
    priority: 'P1',
    urgency: 'medium',
    assignee: '自己',
    tags: [],
    pool_id: 'work',
    manual_pool: false,
    deadline_at: null,
    remind_before_minutes: 30,
    completed_at: null,
    created_at: '2026-12-10T09:00:00+08:00',
    updated_at: '2026-12-10T09:00:00+08:00',
    bubble_score: 40,
    card_opacity: 0.85,
    tier: 'normal',
    is_overdue: false,
    seconds_until_deadline: null,
    ...over,
  });

  it('indexes completed tasks, pending tasks, and dot summaries across dates', () => {
    const tDoneOld = mkDatedTask({
      id: 'done-10',
      status: 'done',
      deadline_at: '2026-12-10T18:00:00+08:00',
      completed_at: '2026-12-11T10:30:00+08:00',
      created_at: '2026-12-10T09:00:00+08:00',
    });
    const tDoneToday = mkDatedTask({
      id: 'done-today',
      status: 'done',
      completed_at: '2026-12-15T11:00:00+08:00',
      created_at: '2026-12-15T09:00:00+08:00',
    });
    const tTodo = mkDatedTask({
      id: 'todo-12',
      status: 'todo',
      deadline_at: '2026-12-12T15:00:00+08:00',
      created_at: '2026-12-10T09:00:00+08:00',
    });

    expect(getTaskDateKeys(tDoneOld)).toEqual(['2026-12-10', '2026-12-11']);

    const summary = buildDateSummaryMap([tDoneOld, tDoneToday, tTodo]);
    expect(summary.get('2026-12-10')).toEqual({ todo: 1, done: 1, total: 2 });
    expect(summary.get('2026-12-11')).toEqual({ todo: 0, done: 1, total: 1 });
    expect(summary.get('2026-12-12')).toEqual({ todo: 1, done: 0, total: 1 });
    expect(summary.get('2026-12-16')).toBeUndefined();

    // Date tab retains BOTH completed and pending tasks for that day
    expect(filterTasksForDate([tDoneOld, tDoneToday, tTodo], '2026-12-11').map((t) => t.id)).toEqual([
      'done-10',
    ]);
    expect(filterTasksForDate([tDoneOld, tDoneToday, tTodo], '2026-12-10').map((t) => t.id)).toEqual([
      'done-10',
      'todo-12',
    ]);

    // "我的待办" shows active tasks + today's done tasks, while older done tasks remain indexed under Date tab
    expect(shouldShowInMyTodos(tTodo, '2026-12-15')).toBe(true);
    expect(shouldShowInMyTodos(tDoneToday, '2026-12-15')).toBe(true);
    expect(shouldShowInMyTodos(tDoneOld, '2026-12-15')).toBe(false);
  });

  it('builds continuous timeline keys covering far history and formats date labels & deadlines', () => {
    const summary = new Map([['2026-08-01', { todo: 0, done: 2, total: 2 }]]);
    const keys = buildTimelineDateKeys('2026-12-15', summary, '2026-12-15');
    expect(keys.includes('2026-08-01')).toBe(true);
    expect(keys.includes('2026-12-15')).toBe(true);

    expect(formatDayShortLabel('2026-12-15', '2026-12-15')).toBe('今天');
    expect(formatDayShortLabel('2026-12-14', '2026-12-15')).toBe('昨天');
    expect(formatDayShortLabel('2026-12-16', '2026-12-15')).toBe('明天');
    expect(formatDefaultDeadlineForDate('2026-12-20')).toMatch(/^2026-12-20T18:00:00[+-]\d{2}:\d{2}$/);
  });
});
