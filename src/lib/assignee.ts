import type { AssigneeDisplayMode } from '../types';

export const DEFAULT_ASSIGNEE = '自己';

export interface AssigneeDisplayContext {
  isPeerTab: boolean;
  /** On a peer tab, default local label for the colleague's own "自己" tasks (e.g. tab name or self_display_alias). */
  peerSelfAlias?: string;
  /** Per-peer display-only alias overrides (actual stored name -> local display name). */
  peerAliases?: Record<string, string>;
  /** Global local display-only alias overrides (actual stored name -> local display name). */
  globalAliases?: Record<string, string>;
  displayMode: AssigneeDisplayMode;
  /** My own LAN display name so tasks assigned to ME on a colleague's board can be highlighted. */
  myLanDisplayName?: string;
}

export interface ResolvedAssigneeDisplay {
  /** Final text shown in the card badge (respects alias & displayMode, never mutates stored value). */
  displayLabel: string;
  /** Canonical stored value on the task (always preserved intact). */
  actualName: string;
  /** True when displayLabel differs from actualName due to local alias mapping. */
  isAliased: boolean;
  /** True when this is the local user's own default "自己" task on their own tab. */
  isLocalSelf: boolean;
  /** True when a colleague's task appears assigned to ME (matches myLanDisplayName or aliased to 我/自己). */
  isAssignedToMe: boolean;
  /** Clear hover tooltip always revealing the underlying actual value. */
  tooltip: string;
}

/**
 * Resolve how a task's assignee should be displayed locally without EVER mutating the stored value.
 *
 * Perspective rules:
 * - On YOUR own tab: "自己" stays "自己" unless you explicitly mapped a display alias for it.
 * - On a COLLEAGUE'S LAN tab: the colleague's stored "自己" represents *that colleague*, NOT you.
 *   By default (`alias` mode) it renders as their customized `self_display_alias` / tab name
 *   while tooltip & stored data keep the real value `"自己"` intact.
 */
export function resolveAssigneeDisplay(
  rawAssignee: string | null | undefined,
  ctx: AssigneeDisplayContext
): ResolvedAssigneeDisplay {
  const actualName = (rawAssignee ?? '').trim() || DEFAULT_ASSIGNEE;
  const isStoredSelf = actualName === DEFAULT_ASSIGNEE;
  const peerAliases = ctx.peerAliases ?? {};
  const globalAliases = ctx.globalAliases ?? {};

  let mappedAlias: string | null = null;
  if (ctx.isPeerTab) {
    if (peerAliases[actualName]?.trim()) {
      mappedAlias = peerAliases[actualName].trim();
    } else if (isStoredSelf && ctx.peerSelfAlias?.trim()) {
      mappedAlias = ctx.peerSelfAlias.trim();
    } else if (!isStoredSelf && globalAliases[actualName]?.trim()) {
      mappedAlias = globalAliases[actualName].trim();
    }
  } else {
    if (globalAliases[actualName]?.trim()) {
      mappedAlias = globalAliases[actualName].trim();
    }
  }

  const isAliased = Boolean(mappedAlias && mappedAlias !== actualName);
  let displayLabel = actualName;
  if (isAliased && mappedAlias) {
    if (ctx.displayMode === 'alias') {
      displayLabel = mappedAlias;
    } else if (ctx.displayMode === 'both') {
      displayLabel = `${mappedAlias} (${actualName})`;
    } else {
      displayLabel = actualName;
    }
  }

  const myNameLc = (ctx.myLanDisplayName ?? '').trim().toLowerCase();
  const isAssignedToMe =
    ctx.isPeerTab &&
    !isStoredSelf &&
    ((myNameLc.length > 0 && actualName.toLowerCase() === myNameLc) ||
      mappedAlias === '我' ||
      mappedAlias === DEFAULT_ASSIGNEE);

  const isLocalSelf = !ctx.isPeerTab && isStoredSelf;

  let tooltip: string;
  if (ctx.isPeerTab && isStoredSelf) {
    tooltip = isAliased
      ? `本地显示：${mappedAlias}｜实际负责人：${actualName}（对方本人，未改原值）`
      : `实际负责人：${actualName}（对方本人）`;
  } else if (isAliased && mappedAlias) {
    tooltip = `本地显示别名：${mappedAlias}｜实际负责人：${actualName}（原值不变）`;
  } else if (isAssignedToMe) {
    tooltip = `负责人：${actualName}（对方指派给你的协作任务）`;
  } else {
    tooltip = `负责人：${actualName}`;
  }

  return {
    displayLabel,
    actualName,
    isAliased,
    isLocalSelf,
    isAssignedToMe,
    tooltip,
  };
}
