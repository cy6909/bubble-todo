import React, { useState } from 'react';
import {
  CalendarDays,
  Check,
  Edit2,
  ExternalLink,
  Eye,
  Plus,
  RefreshCw,
  UserCog,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { LanPeerTab } from '../types';
import { COLLEAGUES_TAB_ID } from '../lib/colleagues';
import { DATE_TAB_ID } from '../lib/dateView';

export interface PeerConnectionMeta {
  online: boolean;
  allowWrite: boolean;
  loading: boolean;
  error?: string | null;
}

interface WorkspaceTabsProps {
  windowMode?: 'main' | 'colleagues';
  peers: LanPeerTab[];
  activeTabId: string; // 'local' | 'dates' | 'colleagues' | peer.id
  colleaguesTodoCount: number;
  colleaguesWindowOpen?: boolean;
  peerMetaMap: Record<string, PeerConnectionMeta>;
  onSelectTab: (tabId: string) => void;
  onRenamePeer: (peerId: string, nextName: string) => Promise<void>;
  onRemovePeer: (peerId: string) => Promise<void>;
  onOpenLanDrawer: (focusPeerId?: string) => void;
  onRefreshActivePeer: () => void;
  onToggleColleaguesWindow?: (initialTab?: string) => void;
}

/**
 * Compact multi-tab sticky-note bar:
 * - Main window: "我的待办" | "同事待办 (N)" | connected LAN peer tabs | "+ 局域网匹配" | "独立同事便签"
 * - Detached colleagues window: "全部同事待办" | connected LAN peer tabs | "+ 局域网匹配"
 */
export const WorkspaceTabs: React.FC<WorkspaceTabsProps> = ({
  windowMode = 'main',
  peers,
  activeTabId,
  colleaguesTodoCount,
  colleaguesWindowOpen = false,
  peerMetaMap,
  onSelectTab,
  onRenamePeer,
  onRemovePeer,
  onOpenLanDrawer,
  onRefreshActivePeer,
  onToggleColleaguesWindow,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  const isColleaguesWindow = windowMode === 'colleagues';

  const startRename = (peer: LanPeerTab) => {
    setEditingId(peer.id);
    setDraftName(peer.name || peer.peer_display_name || peer.host);
  };

  const commitRename = async (peerId: string) => {
    const trimmed = draftName.trim();
    setEditingId(null);
    if (trimmed) {
      await onRenamePeer(peerId, trimmed);
    }
  };

  return (
    <div
      className="flex items-center gap-1.5 px-3.5 pb-1.5 overflow-x-auto select-none"
      style={{ borderBottom: '1px solid var(--chip-border)' }}
    >
      {/* Home Tab & Date Tab (main window only) */}
      {!isColleaguesWindow && (
        <>
          <button
            type="button"
            onClick={() => onSelectTab('local')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 transition-all"
            style={
              activeTabId === 'local'
                ? {
                    background: 'var(--btn-active-bg)',
                    color: 'var(--btn-active-text)',
                    border: '1px solid var(--accent)',
                  }
                : {
                    background: 'var(--btn-bg)',
                    color: 'var(--text-secondary)',
                    border: '1px solid transparent',
                  }
            }
          >
            <span>我的待办</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab(DATE_TAB_ID)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 transition-all"
            style={
              activeTabId === DATE_TAB_ID
                ? {
                    background: 'var(--btn-active-bg)',
                    color: 'var(--btn-active-text)',
                    border: '1px solid var(--accent)',
                  }
                : {
                    background: 'var(--btn-bg)',
                    color: 'var(--text-secondary)',
                    border: '1px solid transparent',
                  }
            }
            title="按日期滑轮与日历查看全部待办（含往日已完成任务）"
          >
            <CalendarDays className="w-3 h-3 shrink-0" />
            <span>按日期</span>
          </button>
        </>
      )}

      {/* Permanent Built-in Colleagues Sticky-Note Tab (Local &assignee columns + LAN peers unified) */}
      <button
        type="button"
        onClick={() => onSelectTab(COLLEAGUES_TAB_ID)}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 transition-all"
        style={
          activeTabId === COLLEAGUES_TAB_ID
            ? {
                background: 'var(--btn-active-bg)',
                color: 'var(--btn-active-text)',
                border: '1px solid var(--accent)',
              }
            : {
                background: 'var(--btn-bg)',
                color: 'var(--text-secondary)',
                border: '1px solid transparent',
              }
        }
        title="汇总查看本机通过 &负责人 指派给同事的待办 + 局域网已连接同事待办（按同事分栏）"
      >
        <Users className="w-3 h-3 shrink-0" />
        <span>{isColleaguesWindow ? '全部同事待办' : '同事待办'}</span>
        {colleaguesTodoCount > 0 && (
          <span
            className="px-1.5 py-0 rounded-full text-[10px] font-mono"
            style={
              activeTabId === COLLEAGUES_TAB_ID
                ? { background: 'var(--accent)', color: '#fff' }
                : { background: 'var(--chip-bg)', color: 'var(--text-primary)' }
            }
          >
            {colleaguesTodoCount}
          </span>
        )}
      </button>

      {/* Connected LAN Colleague Tabs */}
      {peers.map((peer) => {
        const isActive = activeTabId === peer.id;
        const meta = peerMetaMap[peer.id];
        const online = meta?.online ?? false;
        const label = peer.name || peer.peer_display_name || peer.host;

        if (editingId === peer.id) {
          return (
            <div
              key={peer.id}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] shrink-0"
              style={{
                background: 'var(--input-bg)',
                border: '1px solid var(--accent)',
              }}
            >
              <input
                autoFocus
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void commitRename(peer.id);
                  } else if (e.key === 'Escape') {
                    setEditingId(null);
                  }
                }}
                onBlur={() => void commitRename(peer.id)}
                className="w-24 bg-transparent outline-none text-[11px] font-medium"
                style={{ color: 'var(--text-primary)' }}
              />
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  void commitRename(peer.id);
                }}
                style={{ color: 'var(--accent)' }}
                title="确认重命名"
              >
                <Check className="w-3 h-3" />
              </button>
            </div>
          );
        }

        return (
          <div
            key={peer.id}
            onClick={() => onSelectTab(peer.id)}
            onDoubleClick={() => startRename(peer)}
            className="group inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-all"
            style={
              isActive
                ? {
                    background: 'var(--btn-active-bg)',
                    color: 'var(--btn-active-text)',
                    border: '1px solid var(--accent)',
                  }
                : {
                    background: 'var(--btn-bg)',
                    color: 'var(--text-secondary)',
                    border: '1px solid transparent',
                  }
            }
            title={`同事节点：${peer.peer_display_name || peer.host} (${peer.host}:${peer.port}) · 双击可重命名标签页`}
          >
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ background: online ? 'var(--success)' : 'var(--text-muted)' }}
            />
            <span className="max-w-[110px] truncate font-semibold">{label}</span>
            {isActive && meta && !meta.allowWrite && online && (
              <span
                className="inline-flex items-center opacity-70"
                title="对方当前设为只读视图"
              >
                <Eye className="w-2.5 h-2.5" />
              </span>
            )}
            {isActive && meta && !online && (
              <span className="inline-flex items-center opacity-70" title={meta.error || '离线'}>
                <WifiOff className="w-2.5 h-2.5" />
              </span>
            )}

            {/* Quick actions on active/hovered peer tab */}
            <div className="inline-flex items-center gap-0.5 ml-0.5">
              {isActive && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRefreshActivePeer();
                  }}
                  className="p-0.5 rounded hover:opacity-100 opacity-70"
                  title="立即刷新同事待办"
                >
                  <RefreshCw className={`w-2.5 h-2.5 ${meta?.loading ? 'animate-spin' : ''}`} />
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  startRename(peer);
                }}
                className="p-0.5 rounded opacity-60 hover:opacity-100"
                title="重命名此标签页"
              >
                <Edit2 className="w-2.5 h-2.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenLanDrawer(peer.id);
                }}
                className="p-0.5 rounded opacity-60 hover:opacity-100"
                title="自定义此标签页的负责人显示别名（不改实际值）"
              >
                <UserCog className="w-2.5 h-2.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void onRemovePeer(peer.id);
                }}
                className="p-0.5 rounded opacity-50 hover:opacity-100"
                title="断开并移除标签页"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </div>
          </div>
        );
      })}

      {/* Connect LAN Colleague Button */}
      <button
        type="button"
        onClick={() => onOpenLanDrawer()}
        className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors hover:opacity-90"
        style={{
          background: 'var(--chip-bg)',
          border: '1px dashed var(--chip-border)',
          color: 'var(--text-secondary)',
        }}
        title="局域网匹配同事待办、管理负责人与显示别名"
      >
        {peers.length === 0 ? (
          <>
            <Wifi className="w-3 h-3" style={{ color: 'var(--accent)' }} />
            <span>局域网匹配</span>
          </>
        ) : (
          <>
            <Plus className="w-3 h-3" style={{ color: 'var(--accent)' }} />
            <Users className="w-3 h-3 opacity-75" />
          </>
        )}
      </button>

      {/* Pop-out / Toggle Detached Floating Colleagues Sticky-Note Window (main window only) */}
      {!isColleaguesWindow && onToggleColleaguesWindow && (
        <button
          type="button"
          onClick={() =>
            onToggleColleaguesWindow(
              activeTabId !== 'local' ? activeTabId : COLLEAGUES_TAB_ID
            )
          }
          className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 transition-all hover:opacity-95"
          style={
            colleaguesWindowOpen
              ? {
                  background: 'var(--accent-soft)',
                  color: 'var(--accent)',
                  border: '1px solid var(--accent)',
                }
              : {
                  background: 'var(--btn-bg)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--chip-border)',
                }
          }
          title={
            colleaguesWindowOpen
              ? '已打开独立「同事便签」悬浮副窗口（点击关闭或切换）'
              : '弹出独立悬浮「同事便签」副窗口，与主便签并排贴在桌面（同款隐藏与呼吸灯逻辑）'
          }
        >
          <ExternalLink className="w-3 h-3 shrink-0" />
          <span>{colleaguesWindowOpen ? '同事便签已弹出' : '独立同事便签'}</span>
        </button>
      )}
    </div>
  );
};
