import React, { useState } from 'react';
import {
  Check,
  Edit2,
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

export interface PeerConnectionMeta {
  online: boolean;
  allowWrite: boolean;
  loading: boolean;
  error?: string | null;
}

interface WorkspaceTabsProps {
  peers: LanPeerTab[];
  activeTabId: string; // 'local' | peer.id
  peerMetaMap: Record<string, PeerConnectionMeta>;
  onSelectTab: (tabId: string) => void;
  onRenamePeer: (peerId: string, nextName: string) => Promise<void>;
  onRemovePeer: (peerId: string) => Promise<void>;
  onOpenLanDrawer: (focusPeerId?: string) => void;
  onRefreshActivePeer: () => void;
}

/**
 * Compact multi-tab workspace bar:
 * - Tab 0: "我的待办" (local board)
 * - Tab 1..N: connected LAN colleague tabs (click to switch, double-click or icon to rename,
 *   configure per-tab assignee display aliases, or disconnect).
 */
export const WorkspaceTabs: React.FC<WorkspaceTabsProps> = ({
  peers,
  activeTabId,
  peerMetaMap,
  onSelectTab,
  onRenamePeer,
  onRemovePeer,
  onOpenLanDrawer,
  onRefreshActivePeer,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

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
      {/* Home Tab: Local Board */}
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
            <span>局域网匹配同事</span>
          </>
        ) : (
          <>
            <Plus className="w-3 h-3" style={{ color: 'var(--accent)' }} />
            <span>连接同事</span>
          </>
        )}
      </button>

      {/* Subtle LAN shortcut icon */}
      {peers.length > 0 && (
        <button
          type="button"
          onClick={() => onOpenLanDrawer()}
          className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10.5px] whitespace-nowrap shrink-0"
          style={{ background: 'var(--btn-bg)', color: 'var(--text-muted)' }}
          title="局域网共享与负责人设置"
        >
          <Users className="w-3 h-3" />
          <span>协作设置</span>
        </button>
      )}
    </div>
  );
};
