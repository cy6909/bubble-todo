import type {
  AppSettings,
  Assignee,
  LanPeerTab,
  PeerBoardResponse,
  Pool,
  TaskWithScore,
} from '../types';
import {
  DEFAULT_ASSIGNEE,
  resolveAssigneeDisplay,
  type AssigneeDisplayContext,
} from './assignee';
import { sortTasksByBubble } from './bubble';
import type { PeerConnectionMeta } from '../components/WorkspaceTabs';

export const COLLEAGUES_TAB_ID = 'colleagues';

const COLLEAGUE_COLORS = [
  '#6CA6DF',
  '#E88B73',
  '#67B894',
  '#9B8EC7',
  '#E39D45',
  '#D67FA8',
  '#5FB3B3',
  '#C98A6B',
];

export function isSelfAssignee(name?: string | null): boolean {
  const n = (name ?? '').trim();
  return !n || n === DEFAULT_ASSIGNEE || n === '我' || n.toLowerCase() === 'self';
}

export interface ColleagueColumn {
  key: string;
  kind: 'local' | 'lan';
  pool: Pool;
  actualAssignee?: string;
  peer?: LanPeerTab;
  peerOnline?: boolean;
  peerAllowWrite?: boolean;
  peerError?: string | null;
  editorPools: Pool[];
  editorAssignees: Assignee[];
  assigneeContext: AssigneeDisplayContext;
  readOnly: boolean;
  tasks: TaskWithScore[];
  sourceBadge: string;
  headerTooltip: string;
}

interface BuildColleagueColumnsParams {
  localPools: Pool[];
  localTasks: TaskWithScore[];
  localAssignees: Assignee[];
  settings: AppSettings;
  peerBoards: Record<string, PeerBoardResponse>;
  peerMetaMap: Record<string, PeerConnectionMeta>;
  searchQuery: string;
}

/**
 * Builds the unified "同事待办" multi-column board combining:
 * 1) Local tasks assigned to colleagues (non-self `&负责人`), grouped 1 column per colleague;
 * 2) Connected LAN colleagues' live tasks, embedded as 1 column per connected peer.
 *
 * All local display aliases are applied strictly at display time without mutating stored values.
 */
export function buildColleagueColumns({
  localPools,
  localTasks,
  localAssignees,
  settings,
  peerBoards,
  peerMetaMap,
  searchQuery,
}: BuildColleagueColumnsParams): ColleagueColumn[] {
  const q = searchQuery.trim().toLowerCase();
  const localCtx: AssigneeDisplayContext = {
    isPeerTab: false,
    globalAliases: settings.assignee_aliases ?? {},
    displayMode: settings.assignee_display_mode ?? 'alias',
    myLanDisplayName: settings.lan.display_name,
  };

  // 1. Collect all non-self local colleagues from both `assignees` table and existing tasks
  const colleagueOrder: string[] = [];
  const colorMap = new Map<string, string>();
  const tasksByColleague = new Map<string, TaskWithScore[]>();

  const registerColleague = (rawName: string, preferredColor?: string) => {
    const trimmed = rawName.trim();
    if (isSelfAssignee(trimmed)) return null;
    const existingKey = colleagueOrder.find((n) => n.toLowerCase() === trimmed.toLowerCase());
    if (existingKey) return existingKey;
    colleagueOrder.push(trimmed);
    colorMap.set(
      trimmed,
      preferredColor || COLLEAGUE_COLORS[(colleagueOrder.length - 1) % COLLEAGUE_COLORS.length]
    );
    tasksByColleague.set(trimmed, []);
    return trimmed;
  };

  for (const a of localAssignees) {
    if (!a.is_self && !isSelfAssignee(a.name)) {
      registerColleague(a.name, a.color);
    }
  }

  for (const t of localTasks) {
    if (isSelfAssignee(t.assignee)) continue;
    const key = registerColleague(t.assignee);
    if (!key) continue;
    if (q) {
      const info = resolveAssigneeDisplay(t.assignee, localCtx);
      const hit =
        t.title.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        info.actualName.toLowerCase().includes(q) ||
        info.displayLabel.toLowerCase().includes(q) ||
        t.tags.some((tag) => tag.toLowerCase().includes(q));
      if (!hit) continue;
    }
    tasksByColleague.get(key)?.push(t);
  }

  const localColumns: ColleagueColumn[] = colleagueOrder.map((actualName, idx) => {
    const resolved = resolveAssigneeDisplay(actualName, localCtx);
    const colTasks = sortTasksByBubble(tasksByColleague.get(actualName) ?? []);
    const color = colorMap.get(actualName) ?? COLLEAGUE_COLORS[idx % COLLEAGUE_COLORS.length];
    return {
      key: `local-colleague:${actualName}`,
      kind: 'local',
      actualAssignee: actualName,
      pool: {
        id: `colleague:${actualName}`,
        name: resolved.displayLabel,
        color,
        match_tags: [],
        match_keywords: [],
        sort_order: idx,
        created_at: '',
      },
      editorPools: localPools,
      editorAssignees: localAssignees,
      assigneeContext: localCtx,
      readOnly: false,
      tasks: colTasks,
      sourceBadge: '本机指派',
      headerTooltip:
        resolved.isAliased
          ? `本机指派给同事（显示别名：${resolved.displayLabel} · 实际存储：${actualName}）`
          : `本机指派给同事「${actualName}」（拖拽卡片到此栏可改派负责人）`,
    };
  });

  // Sort local columns: colleagues with active todo tasks come first
  localColumns.sort((a, b) => {
    const aTodo = a.tasks.filter((t) => t.status === 'todo').length;
    const bTodo = b.tasks.filter((t) => t.status === 'todo').length;
    if (aTodo > 0 && bTodo === 0) return -1;
    if (aTodo === 0 && bTodo > 0) return 1;
    return 0;
  });

  // 2. Append connected LAN colleagues as live columns right beside local colleague columns
  const peers = settings.lan.peers ?? [];
  const lanColumns: ColleagueColumn[] = peers.map((peer, idx) => {
    const board = peerBoards[peer.id];
    const meta = peerMetaMap[peer.id];
    const online = meta?.online ?? Boolean(board);
    const allowWrite = board?.allow_write ?? meta?.allowWrite ?? false;
    const label = peer.name || peer.peer_display_name || peer.host;
    const peerCtx: AssigneeDisplayContext = {
      isPeerTab: true,
      peerSelfAlias: peer.self_display_alias || label,
      peerAliases: peer.assignee_aliases ?? {},
      globalAliases: settings.assignee_aliases ?? {},
      displayMode: peer.assignee_display_mode ?? 'alias',
      myLanDisplayName: settings.lan.display_name,
    };

    const rawPeerTasks = board?.tasks ?? [];
    const filteredPeerTasks = q
      ? rawPeerTasks.filter((t) => {
          const info = resolveAssigneeDisplay(t.assignee, peerCtx);
          return (
            t.title.toLowerCase().includes(q) ||
            t.description.toLowerCase().includes(q) ||
            info.actualName.toLowerCase().includes(q) ||
            info.displayLabel.toLowerCase().includes(q) ||
            label.toLowerCase().includes(q) ||
            t.tags.some((tag) => tag.toLowerCase().includes(q))
          );
        })
      : rawPeerTasks;

    const color = COLLEAGUE_COLORS[(localColumns.length + idx) % COLLEAGUE_COLORS.length];
    return {
      key: `lan-peer:${peer.id}`,
      kind: 'lan',
      peer,
      peerOnline: online,
      peerAllowWrite: allowWrite,
      peerError: meta?.error ?? null,
      pool: {
        id: `lan-peer:${peer.id}`,
        name: label,
        color,
        match_tags: [],
        match_keywords: [],
        sort_order: 1000 + idx,
        created_at: '',
      },
      editorPools: board?.pools ?? [],
      editorAssignees: board?.assignees ?? [],
      assigneeContext: peerCtx,
      readOnly: !allowWrite,
      tasks: sortTasksByBubble(filteredPeerTasks),
      sourceBadge: !online ? '局域网 · 离线' : allowWrite ? '局域网 · 协作' : '局域网 · 只读',
      headerTooltip: `局域网同事：${peer.peer_display_name || peer.host} (${peer.host}:${peer.port}) · 点击可切换至其完整分池视图`,
    };
  });

  return [...localColumns, ...lanColumns];
}

/**
 * Counts active (todo) tasks across all local colleague tasks and connected LAN peers.
 */
export function countColleagueTodoTasks(
  localTasks: TaskWithScore[],
  peerBoards: Record<string, PeerBoardResponse>,
  peers: LanPeerTab[]
): number {
  let count = 0;
  for (const t of localTasks) {
    if (t.status === 'todo' && !isSelfAssignee(t.assignee)) {
      count += 1;
    }
  }
  for (const p of peers) {
    const board = peerBoards[p.id];
    if (!board) continue;
    for (const t of board.tasks) {
      if (t.status === 'todo') {
        count += 1;
      }
    }
  }
  return count;
}
