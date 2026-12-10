import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  Copy,
  History,
  Plug,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  DailySnapshot,
  DailySummaryContext,
  DeadlineAlertsResult,
  RuntimeInfo,
} from '../types';
import { api } from '../lib/api';

interface AiSummaryDrawerProps {
  onClose: () => void;
  onRefreshBoard: () => Promise<void>;
}

type TabKey = 'summary' | 'snapshots' | 'mcp';

/**
 * Mounted-on-demand drawer for AI daily summary context, deadline alerts,
 * historical daily snapshots, manual snapshot trigger, and MCP integration config.
 */
export const AiSummaryDrawer: React.FC<AiSummaryDrawerProps> = ({
  onClose,
  onRefreshBoard,
}) => {
  const [tab, setTab] = useState<TabKey>('summary');
  const [summary, setSummary] = useState<DailySummaryContext | null>(null);
  const [alerts, setAlerts] = useState<DeadlineAlertsResult | null>(null);
  const [snapshots, setSnapshots] = useState<DailySnapshot[]>([]);
  const [runtime, setRuntime] = useState<RuntimeInfo | null>(null);
  const [cleanOnTrigger, setCleanOnTrigger] = useState(true);
  const [triggerMsg, setTriggerMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadData = async () => {
    setLoading(true);
    try {
      const [s, a, snaps, rt] = await Promise.all([
        api.getDailySummaryContext(),
        api.getDeadlineAlerts(24),
        api.listSnapshots(14),
        api.getRuntimeInfo(),
      ]);
      setSummary(s);
      setAlerts(a);
      setSnapshots(snaps);
      setRuntime(rt);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore clipboard error
    }
  };

  const handleManualSnapshot = async () => {
    setTriggerMsg(null);
    const res = await api.triggerSnapshotNow({
      cleanDone: cleanOnTrigger,
      forceOverwrite: true,
    });
    setTriggerMsg(
      `已归档 ${res.snapshot.snapshot_date}（总 ${res.snapshot.total_count} / 完成 ${res.snapshot.completed_count} / 清理已完成 ${res.cleaned_done_count} 条）`
    );
    await Promise.all([loadData(), onRefreshBoard()]);
  };

  const stdioConfigJson = JSON.stringify(
    {
      mcpServers: {
        'bubble-todo': {
          command: 'bubble-todo-mcp.exe',
          args: [],
        },
      },
    },
    null,
    2
  );

  const httpConfigJson = JSON.stringify(
    {
      mcpServers: {
        'bubble-todo-http': {
          url: runtime?.mcp_http_default_url ?? 'http://127.0.0.1:17891/mcp',
        },
      },
    },
    null,
    2
  );

  const buildAiPromptText = () => {
    if (!summary) return '';
    return [
      `请基于以下 ${summary.date} 的桌面待办上下文，生成简明「今日小结、明日聚焦与风险告警」：`,
      JSON.stringify({ summary, alerts }, null, 2),
    ].join('\n\n');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end p-3"
      style={{ background: 'rgba(0, 0, 0, 0.22)' }}
      onClick={onClose}
    >
      <div
        className="glass-popover w-full max-w-[440px] h-full flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-4 py-3"
          style={{ borderBottom: '1px solid var(--chip-border)' }}
        >
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Sparkles className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            <span>AI 助手 · 快照与 MCP</span>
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

        {/* Tabs */}
        <div className="flex gap-1.5 px-4 pt-3 pb-2">
          {(
            [
              ['summary', '今日小结 & 告警', Sparkles],
              ['snapshots', '历史快照', History],
              ['mcp', 'MCP 接入', Plug],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-xl text-xs font-medium transition-colors"
              style={
                tab === key
                  ? { background: 'var(--btn-active-bg)', color: 'var(--btn-active-text)' }
                  : { background: 'var(--btn-bg)', color: 'var(--text-secondary)' }
              }
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-3 text-xs">
          {loading ? (
            <div className="py-12 text-center" style={{ color: 'var(--text-muted)' }}>
              正在加载数据...
            </div>
          ) : tab === 'summary' && summary ? (
            <>
              <div className="grid grid-cols-4 gap-2">
                {[
                  ['活跃待办', summary.total_active, 'var(--text-primary)'],
                  ['今日完成', summary.completed_today.length, 'var(--success)'],
                  ['今日到期', summary.due_today.length, 'var(--warning)'],
                  ['已逾期', summary.overdue.length, 'var(--danger)'],
                ].map(([label, val, color]) => (
                  <div
                    key={label as string}
                    className="p-2.5 rounded-xl text-center"
                    style={{ background: 'var(--btn-bg)' }}
                  >
                    <div className="text-base font-bold" style={{ color: color as string }}>
                      {val as number}
                    </div>
                    <div className="text-[10.5px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      {label as string}
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => void copyText('prompt', buildAiPromptText())}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-xl font-semibold text-white"
                style={{ background: 'var(--accent)' }}
              >
                {copiedKey === 'prompt' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedKey === 'prompt' ? '已复制今日上下文' : '一键复制 AI 每日复盘上下文'}</span>
              </button>

              {/* Deadline Alerts */}
              <div>
                <div className="flex items-center gap-1.5 font-semibold mb-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" style={{ color: 'var(--warning)' }} />
                  <span>24 小时内临期与逾期告警 ({alerts?.alerts.length ?? 0})</span>
                </div>
                {alerts && alerts.alerts.length > 0 ? (
                  <div className="space-y-1.5">
                    {alerts.alerts.map((a) => (
                      <div
                        key={a.task.id}
                        className="p-2 rounded-xl flex items-center justify-between gap-2"
                        style={{ background: 'var(--btn-bg)' }}
                      >
                        <div className="min-w-0">
                          <div className="font-medium truncate">{a.task.title}</div>
                          <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                            !{a.task.priority} · 得分 {a.task.bubble_score}
                          </div>
                        </div>
                        <span
                          className="px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0"
                          style={{
                            background:
                              a.stage === 'overdue'
                                ? 'rgba(217, 78, 65, 0.16)'
                                : 'var(--accent-soft)',
                            color: a.stage === 'overdue' ? 'var(--danger)' : 'var(--accent)',
                          }}
                        >
                          {a.minutes_delta <= 0
                            ? `逾期 ${Math.abs(a.minutes_delta)}m`
                            : `剩余 ${a.minutes_delta}m`}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-3 rounded-xl text-center" style={{ background: 'var(--btn-bg)', color: 'var(--text-muted)' }}>
                    未来 24 小时内暂无临期或逾期告警
                  </div>
                )}
              </div>

              {/* Pool distribution */}
              <div>
                <div className="font-semibold mb-1.5">各分池负载分布</div>
                <div className="space-y-1">
                  {summary.pool_stats.map((ps) => (
                    <div
                      key={ps.pool_id}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-lg"
                      style={{ background: 'var(--btn-bg)' }}
                    >
                      <span>{ps.pool_name}</span>
                      <span style={{ color: 'var(--text-secondary)' }}>
                        待办 {ps.todo_count} · 已完成 {ps.done_count}
                        {ps.overdue_count > 0 ? ` · 逾期 ${ps.overdue_count}` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : tab === 'snapshots' ? (
            <>
              <div
                className="p-3 rounded-xl space-y-2"
                style={{ background: 'var(--btn-bg)', border: '1px solid var(--chip-border)' }}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold">手动触发今日快照</span>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px]">
                    <input
                      type="checkbox"
                      checked={cleanOnTrigger}
                      onChange={(e) => setCleanOnTrigger(e.target.checked)}
                    />
                    <span>提交后清理已完成</span>
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => void handleManualSnapshot()}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg font-semibold text-white"
                  style={{ background: 'var(--accent)' }}
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>立即归档当前状态</span>
                </button>
                {triggerMsg && (
                  <div className="text-[11px]" style={{ color: 'var(--success)' }}>
                    {triggerMsg}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                {snapshots.length === 0 ? (
                  <div className="py-8 text-center" style={{ color: 'var(--text-muted)' }}>
                    尚无历史快照，每日定时或点击上方按钮即可生成
                  </div>
                ) : (
                  snapshots.map((snap) => (
                    <div
                      key={snap.id}
                      className="p-2.5 rounded-xl space-y-1"
                      style={{ background: 'var(--btn-bg)', border: '1px solid var(--chip-border)' }}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-semibold">{snap.snapshot_date}</span>
                        <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                          总 {snap.total_count} · 完成 {snap.completed_count} · 逾期 {snap.overdue_count}
                        </span>
                      </div>
                      {snap.ai_summary && (
                        <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                          {snap.ai_summary}
                        </p>
                      )}
                    </div>
                  ))
                )}
              </div>
            </>
          ) : (
            <>
              <div
                className="p-2.5 rounded-xl space-y-1 text-[11px]"
                style={{ background: 'var(--btn-bg)' }}
              >
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>本地实时同步 API：</span>
                  <code className="font-mono">{runtime?.api_url}</code>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>SQLite ({runtime?.journal_mode?.toUpperCase()})：</span>
                  <code className="font-mono break-all">{runtime?.db_path}</code>
                </div>
                <div style={{ color: 'var(--text-secondary)' }}>
                  支持 9 个 MCP Tools：list_tasks / create_task / update_task / complete_task /
                  get_daily_summary_context / get_deadline_alerts / get_daily_snapshots /
                  trigger_snapshot_now / manage_pools
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="font-semibold">方式 A：stdio 模式（推荐本地 AI 客户端）</span>
                  <button
                    type="button"
                    onClick={() => void copyText('stdio', stdioConfigJson)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px]"
                    style={{ background: 'var(--btn-bg)' }}
                  >
                    {copiedKey === 'stdio' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>复制</span>
                  </button>
                </div>
                <pre
                  className="p-2.5 rounded-xl font-mono text-[11px] overflow-x-auto"
                  style={{ background: 'var(--input-bg)', border: '1px solid var(--chip-border)' }}
                >
                  {stdioConfigJson}
                </pre>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="font-semibold">方式 B：Streamable HTTP 模式</span>
                  <button
                    type="button"
                    onClick={() => void copyText('http', httpConfigJson)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px]"
                    style={{ background: 'var(--btn-bg)' }}
                  >
                    {copiedKey === 'http' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>复制</span>
                  </button>
                </div>
                <pre
                  className="p-2.5 rounded-xl font-mono text-[11px] overflow-x-auto"
                  style={{ background: 'var(--input-bg)', border: '1px solid var(--chip-border)' }}
                >
                  {httpConfigJson}
                </pre>
                <div className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                  启动命令：<code className="font-mono">bubble-todo-mcp.exe --http 127.0.0.1:17891</code>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
