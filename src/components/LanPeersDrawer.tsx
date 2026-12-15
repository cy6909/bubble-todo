import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Link2,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  UserPlus,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  Assignee,
  AssigneeDisplayMode,
  DiscoveredPeer,
  LanPeerTab,
  LanSettings,
  LanStatusInfo,
} from '../types';
import { api } from '../lib/api';

interface LanPeersDrawerProps {
  settings: AppSettings;
  assignees: Assignee[];
  initialFocusPeerId?: string | null;
  onSaveSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onCreateAssignee: (name: string) => Promise<void>;
  onDeleteAssignee: (id: string) => Promise<void>;
  onSelectPeerTab: (peerId: string) => void;
  onClose: () => void;
}

type DrawerTab = 'lan' | 'peers' | 'assignees';

/**
 * Mounted-on-demand drawer for:
 * 1. LAN discovery, pairing code, manual IP connection, and local share permissions.
 * 2. Connected colleague tabs: rename tab & customize display-only assignee aliases (actual values untouched!).
 * 3. Local assignees list & global display-only alias overrides.
 */
export const LanPeersDrawer: React.FC<LanPeersDrawerProps> = ({
  settings,
  assignees,
  initialFocusPeerId,
  onSaveSettings,
  onCreateAssignee,
  onDeleteAssignee,
  onSelectPeerTab,
  onClose,
}) => {
  const [tab, setTab] = useState<DrawerTab>(initialFocusPeerId ? 'peers' : 'lan');
  const [status, setStatus] = useState<LanStatusInfo | null>(null);
  const [discovered, setDiscovered] = useState<DiscoveredPeer[]>([]);
  const [scanning, setScanning] = useState(false);

  // Local share settings draft
  const [lanDraft, setLanDraft] = useState<LanSettings>(settings.lan);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Manual / Discovered Connect form
  const [connHost, setConnHost] = useState('');
  const [connPort, setConnPort] = useState('17892');
  const [connCode, setConnCode] = useState('');
  const [connTabName, setConnTabName] = useState('');
  const [connecting, setConnecting] = useState(false);

  // Local Assignees & Global Aliases draft
  const [newPersonName, setNewPersonName] = useState('');
  const [globalDisplayMode, setGlobalDisplayMode] = useState<AssigneeDisplayMode>(
    settings.assignee_display_mode ?? 'alias'
  );
  const [globalAliases, setGlobalAliases] = useState<Record<string, string>>(
    settings.assignee_aliases ?? {}
  );
  const [newGlobalFrom, setNewGlobalFrom] = useState('');
  const [newGlobalTo, setNewGlobalTo] = useState('');

  useEffect(() => {
    setLanDraft(settings.lan);
    setGlobalDisplayMode(settings.assignee_display_mode ?? 'alias');
    setGlobalAliases(settings.assignee_aliases ?? {});
  }, [settings]);

  const scanLan = useCallback(async () => {
    setScanning(true);
    try {
      const [st, list] = await Promise.all([api.getLanStatus(), api.discoverLanPeers()]);
      setStatus(st);
      setDiscovered(list);
      // Wait 350ms for UDP discover replies to arrive and re-read once
      window.setTimeout(async () => {
        try {
          const refreshed = await api.discoverLanPeers();
          setDiscovered(refreshed);
        } catch {
          // ignore
        } finally {
          setScanning(false);
        }
      }, 380);
    } catch (e) {
      setScanning(false);
      setMsg({ kind: 'err', text: `局域网状态获取失败：${String(e)}` });
    }
  }, []);

  useEffect(() => {
    void scanLan();
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose, scanLan]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // ignore
    }
  };

  const regeneratePairCode = () => {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    setLanDraft((d) => ({ ...d, pair_code: code }));
  };

  const saveLanShareConfig = async () => {
    setMsg(null);
    try {
      await onSaveSettings({ lan: lanDraft });
      const st = await api.getLanStatus();
      setStatus(st);
      setMsg({ kind: 'ok', text: '局域网共享配置已保存并立即生效' });
    } catch (e) {
      setMsg({ kind: 'err', text: String(e) });
    }
  };

  const connectToPeer = async (opts: {
    host: string;
    port: number;
    pairCode: string;
    customName?: string;
  }) => {
    const host = opts.host.trim();
    if (!host) return;
    setConnecting(true);
    setMsg(null);
    try {
      const board = await api.fetchLanPeerBoard(host, opts.port, opts.pairCode.trim());
      const existingPeers = settings.lan.peers ?? [];
      const existing = existingPeers.find(
        (p) =>
          (board.node_id && p.peer_node_id === board.node_id) ||
          (p.host === host && p.port === opts.port)
      );
      const tabName =
        opts.customName?.trim() ||
        existing?.name ||
        board.display_name ||
        host;

      const peerEntry: LanPeerTab = existing
        ? {
            ...existing,
            name: tabName,
            host,
            port: opts.port,
            pair_code: opts.pairCode.trim(),
            peer_node_id: board.node_id || existing.peer_node_id,
            peer_display_name: board.display_name || existing.peer_display_name,
          }
        : {
            id: `peer_${Date.now().toString(36)}`,
            name: tabName,
            host,
            port: opts.port,
            pair_code: opts.pairCode.trim(),
            peer_node_id: board.node_id,
            peer_display_name: board.display_name || host,
            self_display_alias: '',
            assignee_display_mode: 'alias',
            assignee_aliases: {},
          };

      const nextPeers = existing
        ? existingPeers.map((p) => (p.id === existing.id ? peerEntry : p))
        : [...existingPeers, peerEntry];

      await onSaveSettings({
        lan: {
          ...settings.lan,
          peers: nextPeers,
        },
      });
      setConnHost('');
      setConnCode('');
      setConnTabName('');
      setMsg({ kind: 'ok', text: `已连接同事「${peerEntry.name}」（${board.tasks.length} 条待办）` });
      onSelectPeerTab(peerEntry.id);
    } catch (e) {
      setMsg({ kind: 'err', text: String(e) });
    } finally {
      setConnecting(false);
    }
  };

  const updatePeerTab = async (updatedPeer: LanPeerTab) => {
    const nextPeers = (settings.lan.peers ?? []).map((p) =>
      p.id === updatedPeer.id ? updatedPeer : p
    );
    await onSaveSettings({
      lan: {
        ...settings.lan,
        peers: nextPeers,
      },
    });
    setMsg({ kind: 'ok', text: `已保存「${updatedPeer.name}」的标签与显示别名设置` });
  };

  const removePeerTab = async (peerId: string) => {
    const nextPeers = (settings.lan.peers ?? []).filter((p) => p.id !== peerId);
    await onSaveSettings({
      lan: {
        ...settings.lan,
        peers: nextPeers,
      },
    });
  };

  const saveGlobalAssigneePrefs = async (
    nextMode: AssigneeDisplayMode,
    nextAliases: Record<string, string>
  ) => {
    setGlobalDisplayMode(nextMode);
    setGlobalAliases(nextAliases);
    await onSaveSettings({
      assignee_display_mode: nextMode,
      assignee_aliases: nextAliases,
    });
    setMsg({ kind: 'ok', text: '全局负责人显示别名已保存（仅改变本地展示，不修改实际存储值）' });
  };

  const [selectedShareIp, setSelectedShareIp] = useState<string | null>(null);
  const effectiveShareIp = selectedShareIp || status?.local_ip || '127.0.0.1';
  const shareAddress = `${effectiveShareIp}:${status?.lan_port ?? lanDraft.lan_port}`;
  const candidateIps = status?.candidate_ips ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end p-3"
      style={{ background: 'rgba(0, 0, 0, 0.22)' }}
      onClick={onClose}
    >
      <div
        className="glass-popover w-full max-w-[460px] h-full flex flex-col overflow-hidden text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-4 py-3"
          style={{ borderBottom: '1px solid var(--chip-border)' }}
        >
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Wifi className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            <span>局域网协作 · 同事标签页与负责人</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-full"
            style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex gap-1.5 px-4 pt-3 pb-2">
          {(
            [
              ['lan', '局域网匹配'],
              ['peers', `同事标签与别名 (${settings.lan.peers.length})`],
              ['assignees', `负责人 (${assignees.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className="flex-1 py-1.5 px-2 rounded-xl text-[11px] font-medium transition-colors"
              style={
                tab === key
                  ? { background: 'var(--btn-active-bg)', color: 'var(--btn-active-text)' }
                  : { background: 'var(--btn-bg)', color: 'var(--text-secondary)' }
              }
            >
              {label}
            </button>
          ))}
        </div>

        {msg && (
          <div
            className="mx-4 mb-2 px-3 py-1.5 rounded-xl text-[11px]"
            style={{
              background:
                msg.kind === 'ok' ? 'rgba(90, 178, 134, 0.14)' : 'rgba(217, 78, 65, 0.14)',
              color: msg.kind === 'ok' ? 'var(--success)' : 'var(--danger)',
            }}
          >
            {msg.text}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-4">
          {tab === 'lan' ? (
            <>
              {/* Section 1: My LAN Share Identity */}
              <section
                className="p-3 rounded-xl space-y-2.5"
                style={{ background: 'var(--btn-bg)', border: '1px solid var(--chip-border)' }}
              >
                <div className="flex items-center justify-between">
                  <div className="font-semibold flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                    <span>本机局域网共享名片</span>
                  </div>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px]">
                    <input
                      type="checkbox"
                      checked={lanDraft.enabled}
                      onChange={(e) => setLanDraft((d) => ({ ...d, enabled: e.target.checked }))}
                    />
                    <span>{lanDraft.enabled ? '已开启' : '已关闭'}</span>
                  </label>
                </div>

                <div className="px-2.5 py-1.5 rounded-lg space-y-1.5" style={{ background: 'var(--input-bg)' }}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        本机局域网地址{status?.local_adapter ? `（${status.local_adapter}，已自动跳过 TUN/虚拟网卡）` : ''}
                      </div>
                      <div className="font-mono font-semibold text-xs truncate">{shareAddress}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyText('addr', shareAddress)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] shrink-0"
                      style={{ background: 'var(--btn-bg)' }}
                    >
                      {copiedKey === 'addr' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedKey === 'addr' ? '已复制' : '复制'}</span>
                    </button>
                  </div>

                  {candidateIps.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        可用网卡：
                      </span>
                      {candidateIps.map((c) => {
                        const active = effectiveShareIp === c.ip;
                        return (
                          <button
                            key={c.ip}
                            type="button"
                            onClick={() => setSelectedShareIp(c.ip)}
                            className="px-1.5 py-0.5 rounded-md text-[10px] font-mono transition-colors"
                            style={
                              active
                                ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                                : { background: 'var(--btn-bg)', color: 'var(--text-secondary)' }
                            }
                            title={`${c.adapter}（广播 ${c.broadcast}）`}
                          >
                            {c.adapter} · {c.ip}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="text-[10.5px] mb-1" style={{ color: 'var(--text-muted)' }}>
                      我在局域网中的称呼
                    </div>
                    <input
                      type="text"
                      value={lanDraft.display_name}
                      onChange={(e) =>
                        setLanDraft((d) => ({ ...d, display_name: e.target.value }))
                      }
                      placeholder="例如：小陈"
                      className="w-full px-2 py-1 rounded-lg text-xs outline-none"
                      style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
                    />
                  </div>
                  <div>
                    <div className="text-[10.5px] mb-1 flex items-center justify-between" style={{ color: 'var(--text-muted)' }}>
                      <span>配对码（留空免密）</span>
                      <button
                        type="button"
                        onClick={regeneratePairCode}
                        className="hover:underline"
                        style={{ color: 'var(--accent)' }}
                      >
                        换一个
                      </button>
                    </div>
                    <input
                      type="text"
                      value={lanDraft.pair_code}
                      onChange={(e) => setLanDraft((d) => ({ ...d, pair_code: e.target.value }))}
                      placeholder="6 位配对码"
                      className="w-full px-2 py-1 rounded-lg font-mono text-xs outline-none"
                      style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 cursor-pointer text-[11px]">
                  <input
                    type="checkbox"
                    checked={lanDraft.allow_write}
                    onChange={(e) => setLanDraft((d) => ({ ...d, allow_write: e.target.checked }))}
                  />
                  <span style={{ color: 'var(--text-secondary)' }}>
                    允许已配对的同事在我的待办中协作新建/勾选/改备注（关闭则为只读查看）
                  </span>
                </label>

                <button
                  type="button"
                  onClick={() => void saveLanShareConfig()}
                  className="w-full py-1.5 rounded-lg font-semibold text-white"
                  style={{ background: 'var(--accent)' }}
                >
                  保存本机共享配置
                </button>
              </section>

              {/* Section 2: Auto-Discovered LAN Colleagues */}
              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">同局域网自动发现的同事 ({discovered.length})</span>
                  <button
                    type="button"
                    onClick={() => void scanLan()}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px]"
                    style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
                  >
                    <RefreshCw className={`w-3 h-3 ${scanning ? 'animate-spin' : ''}`} />
                    <span>{scanning ? '扫描中...' : '重新扫描'}</span>
                  </button>
                </div>

                {discovered.length === 0 ? (
                  <div
                    className="p-3 rounded-xl text-center text-[11px]"
                    style={{ background: 'var(--btn-bg)', color: 'var(--text-muted)' }}
                  >
                    暂未自动发现同网段同事（若企业 Wi-Fi 隔离了 UDP 广播，可在下方直接输入同事 IP:端口连接）
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {discovered.map((peer) => (
                      <div
                        key={peer.node_id}
                        className="p-2.5 rounded-xl flex items-center justify-between gap-2"
                        style={{ background: 'var(--btn-bg)', border: '1px solid var(--chip-border)' }}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{peer.display_name}</div>
                          <div className="text-[10.5px] font-mono" style={{ color: 'var(--text-muted)' }}>
                            {peer.host}:{peer.lan_port} · {peer.allow_write ? '可协作' : '只读'} ·{' '}
                            {peer.require_code ? '需配对码' : '免配对码'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (peer.require_code) {
                              setConnHost(peer.host);
                              setConnPort(String(peer.lan_port));
                              setConnTabName(peer.display_name);
                              setMsg({
                                kind: 'ok',
                                text: `已填入「${peer.display_name}」地址，请在下方输入对方的 6 位配对码后连接`,
                              });
                            } else {
                              void connectToPeer({
                                host: peer.host,
                                port: peer.lan_port,
                                pairCode: '',
                                customName: peer.display_name,
                              });
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-white shrink-0"
                          style={{ background: 'var(--accent)' }}
                        >
                          <Link2 className="w-3 h-3" />
                          <span>{peer.require_code ? '填码连接' : '一键连接'}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Section 3: Manual Connect by IP:Port */}
              <section
                className="p-3 rounded-xl space-y-2"
                style={{ background: 'var(--btn-bg)', border: '1px dashed var(--chip-border)' }}
              >
                <div className="font-semibold">手动输入局域网地址连接同事</div>
                <div className="grid grid-cols-3 gap-1.5">
                  <input
                    type="text"
                    value={connHost}
                    onChange={(e) => setConnHost(e.target.value)}
                    placeholder="同事 IP（如 192.168.1.25）"
                    className="col-span-2 px-2 py-1.5 rounded-lg font-mono text-xs outline-none"
                    style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
                  />
                  <input
                    type="number"
                    value={connPort}
                    onChange={(e) => setConnPort(e.target.value)}
                    placeholder="端口 17892"
                    className="px-2 py-1.5 rounded-lg font-mono text-xs outline-none"
                    style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
                  />
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="text"
                    value={connCode}
                    onChange={(e) => setConnCode(e.target.value)}
                    placeholder="对方配对码（免密可留空）"
                    className="px-2 py-1.5 rounded-lg font-mono text-xs outline-none"
                    style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
                  />
                  <input
                    type="text"
                    value={connTabName}
                    onChange={(e) => setConnTabName(e.target.value)}
                    placeholder="自定义标签页名（可选）"
                    className="px-2 py-1.5 rounded-lg text-xs outline-none"
                    style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
                  />
                </div>
                <button
                  type="button"
                  disabled={connecting || !connHost.trim()}
                  onClick={() =>
                    void connectToPeer({
                      host: connHost,
                      port: Number(connPort) || 17892,
                      pairCode: connCode,
                      customName: connTabName,
                    })
                  }
                  className="w-full py-1.5 rounded-lg font-semibold text-white disabled:opacity-40"
                  style={{ background: 'var(--accent)' }}
                >
                  {connecting ? '正在握手连接...' : '连接并添加为新标签页'}
                </button>
              </section>
            </>
          ) : tab === 'peers' ? (
            <>
              <div
                className="p-2.5 rounded-xl text-[11px] leading-relaxed"
                style={{ background: 'var(--accent-soft)', color: 'var(--text-primary)' }}
              >
                <b>责任人视角与本地别名说明：</b>对方待办里默认的「自己」实际代表对方本人。你可以自定义每个标签页的名称以及「对方本人 / 任意负责人」在你本机上的显示别名——<b>仅影响本地显示，不会改动对方或任务中的实际存储值</b>，悬停徽章可随时查看实际值。
              </div>

              {settings.lan.peers.length === 0 ? (
                <div
                  className="py-10 text-center"
                  style={{ color: 'var(--text-muted)' }}
                >
                  暂未连接同事标签页，请先在「局域网匹配」中连接同事
                </div>
              ) : (
                <div className="space-y-3">
                  {settings.lan.peers.map((peer) => (
                    <PeerAliasEditorCard
                      key={peer.id}
                      peer={peer}
                      highlighted={peer.id === initialFocusPeerId}
                      onSave={updatePeerTab}
                      onRemove={removePeerTab}
                      onOpenTab={() => {
                        onSelectPeerTab(peer.id);
                        onClose();
                      }}
                    />
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              {/* Local Assignees Management */}
              <section className="space-y-2">
                <div className="font-semibold flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                  <span>负责人列表（输入 &姓名 可快速选择或自动新增）</span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {assignees.map((a) => (
                    <span
                      key={a.id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium"
                      style={{
                        background: 'var(--btn-bg)',
                        border: '1px solid var(--chip-border)',
                      }}
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ background: a.color }}
                      />
                      <span>{a.name}</span>
                      {a.is_self ? (
                        <span className="text-[10px] opacity-60">(默认)</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void onDeleteAssignee(a.id)}
                          className="opacity-50 hover:opacity-100"
                          style={{ color: 'var(--danger)' }}
                          title="删除此负责人（原任务将恢复为默认「自己」）"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </span>
                  ))}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newPersonName.trim()) return;
                    void onCreateAssignee(newPersonName.trim()).then(() => setNewPersonName(''));
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    type="text"
                    value={newPersonName}
                    onChange={(e) => setNewPersonName(e.target.value)}
                    placeholder="新增负责人姓名（如 张三）"
                    className="flex-1 px-2.5 py-1.5 rounded-lg text-xs outline-none"
                    style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
                  />
                  <button
                    type="submit"
                    disabled={!newPersonName.trim()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-semibold text-white disabled:opacity-40"
                    style={{ background: 'var(--accent)' }}
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>新增</span>
                  </button>
                </form>
              </section>

              {/* Global Display-Only Assignee Aliases */}
              <section
                className="pt-3 space-y-2"
                style={{ borderTop: '1px solid var(--chip-border)' }}
              >
                <div className="font-semibold">「我的待办」负责人本地显示别名（实际值不变）</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['alias', '仅显示别名'],
                      ['both', '别名 (原值)'],
                      ['original', '原样显示'],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => void saveGlobalAssigneePrefs(mode, globalAliases)}
                      className="py-1.5 px-2 rounded-lg text-[11px] font-medium"
                      style={
                        globalDisplayMode === mode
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
                      {label}
                    </button>
                  ))}
                </div>

                <div className="space-y-1.5">
                  {Object.entries(globalAliases).map(([actual, alias]) => (
                    <div
                      key={actual}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-lg"
                      style={{ background: 'var(--btn-bg)' }}
                    >
                      <span>
                        <code>{actual}</code> → <b>{alias}</b>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const next = { ...globalAliases };
                          delete next[actual];
                          void saveGlobalAssigneePrefs(globalDisplayMode, next);
                        }}
                        style={{ color: 'var(--danger)' }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-5 gap-1.5">
                  <input
                    type="text"
                    value={newGlobalFrom}
                    onChange={(e) => setNewGlobalFrom(e.target.value)}
                    placeholder="实际名（如 张三）"
                    className="col-span-2 px-2 py-1 rounded-lg text-[11px] outline-none"
                    style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
                  />
                  <input
                    type="text"
                    value={newGlobalTo}
                    onChange={(e) => setNewGlobalTo(e.target.value)}
                    placeholder="显示别名（如 后端张工）"
                    className="col-span-2 px-2 py-1 rounded-lg text-[11px] outline-none"
                    style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
                  />
                  <button
                    type="button"
                    disabled={!newGlobalFrom.trim() || !newGlobalTo.trim()}
                    onClick={() => {
                      const next = {
                        ...globalAliases,
                        [newGlobalFrom.trim()]: newGlobalTo.trim(),
                      };
                      setNewGlobalFrom('');
                      setNewGlobalTo('');
                      void saveGlobalAssigneePrefs(globalDisplayMode, next);
                    }}
                    className="inline-flex items-center justify-center rounded-lg font-semibold text-white disabled:opacity-40"
                    style={{ background: 'var(--accent)' }}
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

const PeerAliasEditorCard: React.FC<{
  peer: LanPeerTab;
  highlighted: boolean;
  onSave: (peer: LanPeerTab) => Promise<void>;
  onRemove: (peerId: string) => Promise<void>;
  onOpenTab: () => void;
}> = ({ peer, highlighted, onSave, onRemove, onOpenTab }) => {
  const [name, setName] = useState(peer.name);
  const [selfAlias, setSelfAlias] = useState(peer.self_display_alias);
  const [mode, setMode] = useState<AssigneeDisplayMode>(peer.assignee_display_mode ?? 'alias');
  const [pairCode, setPairCode] = useState(peer.pair_code);
  const [aliases, setAliases] = useState<Record<string, string>>(peer.assignee_aliases ?? {});
  const [fromKey, setFromKey] = useState('');
  const [toVal, setToVal] = useState('');

  const handleSave = () => {
    void onSave({
      ...peer,
      name: name.trim() || peer.peer_display_name || peer.host,
      self_display_alias: selfAlias.trim(),
      assignee_display_mode: mode,
      pair_code: pairCode.trim(),
      assignee_aliases: aliases,
    });
  };

  return (
    <div
      className="p-3 rounded-xl space-y-2.5"
      style={{
        background: 'var(--btn-bg)',
        border: highlighted ? '1.5px solid var(--accent)' : '1px solid var(--chip-border)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold truncate">{peer.name || peer.peer_display_name}</div>
          <div className="text-[10.5px] font-mono" style={{ color: 'var(--text-muted)' }}>
            {peer.host}:{peer.port}（远端原名：{peer.peer_display_name || '未知'}）
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onOpenTab}
            className="px-2 py-1 rounded-lg text-[11px] font-medium"
            style={{ background: 'var(--btn-active-bg)', color: 'var(--btn-active-text)' }}
          >
            查看
          </button>
          <button
            type="button"
            onClick={() => void onRemove(peer.id)}
            className="p-1 rounded-lg opacity-65 hover:opacity-100"
            style={{ color: 'var(--danger)' }}
            title="断开连接"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <div className="text-[10.5px] mb-1" style={{ color: 'var(--text-muted)' }}>
            标签页名称（可自定义重命名）
          </div>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-2 py-1 rounded-lg text-xs outline-none"
            style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
          />
        </div>
        <div>
          <div className="text-[10.5px] mb-1" style={{ color: 'var(--text-muted)' }}>
            对方「自己」的本地显示名
          </div>
          <input
            type="text"
            value={selfAlias}
            onChange={(e) => setSelfAlias(e.target.value)}
            placeholder={`默认：${name || peer.peer_display_name || '对方'}`}
            className="w-full px-2 py-1 rounded-lg text-xs outline-none"
            style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <div className="text-[10.5px] mb-1" style={{ color: 'var(--text-muted)' }}>
            责任人显示方式（实际值不变）
          </div>
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as AssigneeDisplayMode)}
            className="w-full px-2 py-1 rounded-lg text-xs outline-none cursor-pointer"
            style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
          >
            <option value="alias">仅显示别名（推荐）</option>
            <option value="both">别名 (原值)</option>
            <option value="original">原样显示实际值</option>
          </select>
        </div>
        <div>
          <div className="text-[10.5px] mb-1" style={{ color: 'var(--text-muted)' }}>
            连接配对码
          </div>
          <input
            type="text"
            value={pairCode}
            onChange={(e) => setPairCode(e.target.value)}
            placeholder="留空免密"
            className="w-full px-2 py-1 rounded-lg font-mono text-xs outline-none"
            style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
          />
        </div>
      </div>

      {/* Per-Peer Custom Display Aliases */}
      <div className="space-y-1.5">
        <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
          自定义负责人显示映射（原名 → 本地显示别名）
        </div>
        {Object.entries(aliases).map(([k, v]) => (
          <div
            key={k}
            className="flex items-center justify-between px-2 py-1 rounded-lg text-[11px]"
            style={{ background: 'var(--input-bg)' }}
          >
            <span>
              <code>{k}</code> → <b>{v}</b>
            </span>
            <button
              type="button"
              onClick={() => {
                const copy = { ...aliases };
                delete copy[k];
                setAliases(copy);
              }}
              style={{ color: 'var(--danger)' }}
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        ))}
        <div className="grid grid-cols-5 gap-1">
          <input
            type="text"
            value={fromKey}
            onChange={(e) => setFromKey(e.target.value)}
            placeholder="实际名"
            className="col-span-2 px-2 py-1 rounded-lg text-[11px] outline-none"
            style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
          />
          <input
            type="text"
            value={toVal}
            onChange={(e) => setToVal(e.target.value)}
            placeholder="本地显示为"
            className="col-span-2 px-2 py-1 rounded-lg text-[11px] outline-none"
            style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
          />
          <button
            type="button"
            disabled={!fromKey.trim() || !toVal.trim()}
            onClick={() => {
              setAliases((prev) => ({ ...prev, [fromKey.trim()]: toVal.trim() }));
              setFromKey('');
              setToVal('');
            }}
            className="inline-flex items-center justify-center rounded-lg text-white disabled:opacity-40"
            style={{ background: 'var(--accent)' }}
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>
      </div>

      <button
        type="button"
        onClick={handleSave}
        className="w-full py-1.5 rounded-lg font-semibold text-white"
        style={{ background: 'var(--accent)' }}
      >
        保存此标签页设置
      </button>
    </div>
  );
};
