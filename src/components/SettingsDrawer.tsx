import React, { useEffect, useState } from 'react';
import { Bell, Plus, RotateCcw, Settings, Sparkles, Trash2, X } from 'lucide-react';
import type {
  AppSettings,
  CloseAction,
  CreatePoolInput,
  Pool,
  PulseEffectStyle,
  ReminderPulseConfig,
  ThemeStyle,
  UpdatePoolInput,
} from '../types';
import { api } from '../lib/api';
import { DEFAULT_REMINDER_PULSE_CONFIG } from '../lib/reminderPulse';

interface SettingsDrawerProps {
  settings: AppSettings;
  pools: Pool[];
  onSaveSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onCreatePool: (input: CreatePoolInput) => Promise<void>;
  onUpdatePool: (input: UpdatePoolInput) => Promise<void>;
  onDeletePool: (id: string) => Promise<void>;
  onSeedDemo: () => Promise<void>;
  onPreviewPulse: (style: PulseEffectStyle) => void;
  onClose: () => void;
}

const PRESET_COLORS = ['#E88B73', '#6CA6DF', '#67B894', '#9B8EC7', '#E39D45', '#D67FA8'];

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  settings,
  pools,
  onSaveSettings,
  onCreatePool,
  onUpdatePool,
  onDeletePool,
  onSeedDemo,
  onPreviewPulse,
  onClose,
}) => {
  const [idleSeconds, setIdleSeconds] = useState(settings.idle_hide_seconds);
  const [deepHideSeconds, setDeepHideSeconds] = useState(settings.deep_hide_seconds);
  const [deepHideOpacity, setDeepHideOpacity] = useState(settings.deep_hide_opacity);
  const [baseOpacity, setBaseOpacity] = useState(settings.base_opacity);
  const [ambientCardWidth, setAmbientCardWidth] = useState(settings.ambient_card_width);
  const [snapshotTime, setSnapshotTime] = useState(settings.snapshot_time);
  const [autoCleanDone, setAutoCleanDone] = useState(settings.auto_clean_done);
  const [keepRecentHours, setKeepRecentHours] = useState(settings.keep_recent_done_hours);
  const [themeStyle, setThemeStyle] = useState<ThemeStyle>(settings.theme_style);
  const [shortcut, setShortcut] = useState(settings.global_shortcut);
  const [minColWidth, setMinColWidth] = useState(settings.min_column_width);
  const [closeAction, setCloseAction] = useState<CloseAction>(settings.close_action ?? 'ask');
  const [autoStart, setAutoStart] = useState<boolean>(settings.auto_start ?? false);
  const [pulseCfg, setPulseCfg] = useState<ReminderPulseConfig>(
    settings.reminder_pulse ?? DEFAULT_REMINDER_PULSE_CONFIG
  );

  const [newPoolName, setNewPoolName] = useState('');
  const [newPoolColor, setNewPoolColor] = useState(PRESET_COLORS[0]);
  const [newPoolTags, setNewPoolTags] = useState('');
  const [newPoolKeywords, setNewPoolKeywords] = useState('');

  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose]);

  const handleSave = async () => {
    setSaving(true);
    setStatusMsg(null);
    try {
      await onSaveSettings({
        idle_hide_seconds: idleSeconds,
        deep_hide_seconds: deepHideSeconds,
        deep_hide_opacity: deepHideOpacity,
        base_opacity: baseOpacity,
        ambient_card_width: ambientCardWidth,
        snapshot_time: snapshotTime,
        auto_clean_done: autoCleanDone,
        keep_recent_done_hours: keepRecentHours,
        theme_style: themeStyle,
        global_shortcut: shortcut.trim() || 'Alt+Space',
        min_column_width: minColWidth,
        close_action: closeAction,
        auto_start: autoStart,
        reminder_pulse: pulseCfg,
      });
      setStatusMsg('设置已保存并立即生效');
    } catch (e) {
      setStatusMsg(String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleAddPool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPoolName.trim()) return;
    await onCreatePool({
      name: newPoolName.trim(),
      color: newPoolColor,
      match_tags: newPoolTags
        .split(/[\s,，]+/)
        .map((s) => s.trim())
        .filter(Boolean),
      match_keywords: newPoolKeywords
        .split(/[\s,，]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    });
    setNewPoolName('');
    setNewPoolTags('');
    setNewPoolKeywords('');
  };

  const handleSeed = async () => {
    await onSeedDemo();
    setStatusMsg('已填入示例待办卡片');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end p-3"
      style={{ background: 'rgba(0, 0, 0, 0.22)' }}
      onClick={onClose}
    >
      <div
        className="glass-popover w-full max-w-[440px] h-full flex flex-col overflow-hidden text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-4 py-3"
          style={{ borderBottom: '1px solid var(--chip-border)' }}
        >
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Settings className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            <span>系统设置与分池规则</span>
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

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
          {/* Theme & Ambient Settings */}
          <section className="space-y-2.5">
            <h3 className="font-semibold text-xs">外观与静默冒泡态</h3>

            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ['pastel-bubble', '风格 D · 柔雾粉彩气泡'],
                  ['warm-dusk', '风格 C · 暮色暖暗夜光'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setThemeStyle(id)}
                  className="px-2.5 py-2 rounded-xl text-left font-medium transition-all"
                  style={
                    themeStyle === id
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

            <div className="space-y-1">
              <div className="flex justify-between">
                <span style={{ color: 'var(--text-secondary)' }}>无操作进入隐藏态时长</span>
                <span className="font-mono font-semibold">{idleSeconds} 秒</span>
              </div>
              <input
                type="range"
                min={3}
                max={60}
                value={idleSeconds}
                onChange={(e) => setIdleSeconds(Number(e.target.value))}
                className="bubble-slider w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between">
                <span style={{ color: 'var(--text-secondary)' }}>隐藏态无触碰进入深度隐藏时长</span>
                <span className="font-mono font-semibold">{deepHideSeconds} 秒</span>
              </div>
              <input
                type="range"
                min={3}
                max={120}
                value={deepHideSeconds}
                onChange={(e) => setDeepHideSeconds(Number(e.target.value))}
                className="bubble-slider w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between">
                <span style={{ color: 'var(--text-secondary)' }}>深度隐藏态不透明度</span>
                <span className="font-mono font-semibold">{Math.round(deepHideOpacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.1}
                max={0.55}
                step={0.02}
                value={deepHideOpacity}
                onChange={(e) => setDeepHideOpacity(Number(e.target.value))}
                className="bubble-slider w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between">
                <span style={{ color: 'var(--text-secondary)' }}>全局基础不透明度（100% 全实心）</span>
                <span className="font-mono font-semibold">{Math.round(baseOpacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.3}
                max={1}
                step={0.05}
                value={baseOpacity}
                onChange={(e) => setBaseOpacity(Number(e.target.value))}
                className="bubble-slider w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between">
                <span style={{ color: 'var(--text-secondary)' }}>隐藏态待办卡片宽度（亦可右侧拖拽调整）</span>
                <span className="font-mono font-semibold">{ambientCardWidth} px</span>
              </div>
              <input
                type="range"
                min={160}
                max={460}
                step={10}
                value={ambientCardWidth}
                onChange={(e) => setAmbientCardWidth(Number(e.target.value))}
                className="bubble-slider w-full"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="text-[11px] mb-1" style={{ color: 'var(--text-muted)' }}>
                  全局唤醒快捷键
                </div>
                <input
                  type="text"
                  value={shortcut}
                  onChange={(e) => setShortcut(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg font-mono text-xs outline-none"
                  style={{
                    background: 'var(--input-bg)',
                    border: '1px solid var(--input-border)',
                  }}
                />
              </div>
              <div>
                <div className="text-[11px] mb-1" style={{ color: 'var(--text-muted)' }}>
                  最小列宽保护 (px)
                </div>
                <input
                  type="number"
                  min={180}
                  max={420}
                  value={minColWidth}
                  onChange={(e) => setMinColWidth(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded-lg font-mono text-xs outline-none"
                  style={{
                    background: 'var(--input-bg)',
                    border: '1px solid var(--input-border)',
                  }}
                />
              </div>
            </div>

            {/* Startup & Window Close Behavior */}
            <div
              className="p-2.5 rounded-xl space-y-2"
              style={{ background: 'var(--btn-bg)', border: '1px solid var(--chip-border)' }}
            >
              <label className="flex items-center justify-between cursor-pointer">
                <div>
                  <div className="font-semibold text-xs">开机自启动</div>
                  <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    登录 Windows 时自动在桌面启动（亦可右键系统托盘快捷开关）
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={autoStart}
                  onChange={(e) => setAutoStart(e.target.checked)}
                />
              </label>

              <div className="pt-1.5" style={{ borderTop: '1px solid var(--chip-border)' }}>
                <div className="text-[11px] mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  点击关闭按钮时行为
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['ask', '每次询问'],
                      ['tray', '缩小至托盘'],
                      ['quit', '直接退出'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setCloseAction(val)}
                      className="py-1.5 px-2 rounded-lg text-[11px] font-medium transition-all"
                      style={
                        closeAction === val
                          ? {
                              background: 'var(--btn-active-bg)',
                              color: 'var(--btn-active-text)',
                              border: '1px solid var(--accent)',
                            }
                          : {
                              background: 'var(--input-bg)',
                              color: 'var(--text-secondary)',
                              border: '1px solid transparent',
                            }
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Multi-Stage Deadline Countdown Visual Pulse Settings */}
          <section
            className="space-y-2.5 pt-3"
            style={{ borderTop: '1px solid var(--chip-border)' }}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-xs">
                <Bell className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                <span>倒计时微光动效提醒（全任务通用）</span>
              </div>
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px]">
                <input
                  type="checkbox"
                  checked={pulseCfg.enabled}
                  onChange={(e) => setPulseCfg((c) => ({ ...c, enabled: e.target.checked }))}
                />
                <span>{pulseCfg.enabled ? '已开启' : '已关闭'}</span>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ['orbit', '✨ 轮廓流光转动'],
                  ['breathe', '💫 柔和呼吸灯'],
                ] as const
              ).map(([styleKey, label]) => (
                <button
                  key={styleKey}
                  type="button"
                  onClick={() => setPulseCfg((c) => ({ ...c, effect_style: styleKey }))}
                  className="px-2.5 py-1.5 rounded-xl text-left font-medium transition-all"
                  style={
                    pulseCfg.effect_style === styleKey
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

            {/* Lead-in start minutes per priority */}
            <div>
              <div className="text-[11px] mb-1" style={{ color: 'var(--text-muted)' }}>
                各优先级提前开始提醒时间（分钟）
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    ['P0', 'start_minutes_p0'],
                    ['P1', 'start_minutes_p1'],
                    ['P2', 'start_minutes_p2'],
                    ['P3', 'start_minutes_p3'],
                  ] as const
                ).map(([label, field]) => (
                  <label
                    key={field}
                    className="flex flex-col gap-0.5 p-1.5 rounded-lg"
                    style={{ background: 'var(--btn-bg)' }}
                  >
                    <span className="text-[10px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      {label} 提前(分)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={240}
                      value={pulseCfg[field]}
                      onChange={(e) =>
                        setPulseCfg((c) => ({
                          ...c,
                          [field]: Math.max(1, Math.min(240, Number(e.target.value) || 1)),
                        }))
                      }
                      className="w-full px-1.5 py-0.5 rounded font-mono text-xs outline-none"
                      style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
                    />
                  </label>
                ))}
              </div>
            </div>

            {/* Multi-stage frequency escalation table */}
            <div className="space-y-1.5">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                阶梯提醒频率（秒）· 直到改期或完成才结束
              </div>

              <div
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg"
                style={{ background: 'var(--btn-bg)' }}
              >
                <span>预警期（起报 ～ 阶段1）</span>
                <div className="flex items-center gap-1">
                  <span style={{ color: 'var(--text-muted)' }}>每</span>
                  <input
                    type="number"
                    min={10}
                    max={3600}
                    value={pulseCfg.early_interval_sec}
                    onChange={(e) =>
                      setPulseCfg((c) => ({
                        ...c,
                        early_interval_sec: Math.max(10, Number(e.target.value) || 60),
                      }))
                    }
                    className="w-16 px-1.5 py-0.5 rounded font-mono text-xs text-center outline-none"
                    style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
                  />
                  <span>秒</span>
                </div>
              </div>

              {(
                [
                  ['阶段 1', 'stage1_minutes', 'stage1_interval_sec'],
                  ['阶段 2', 'stage2_minutes', 'stage2_interval_sec'],
                  ['最后冲刺', 'stage3_minutes', 'stage3_interval_sec'],
                ] as const
              ).map(([title, minKey, secKey]) => (
                <div
                  key={minKey}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg"
                  style={{ background: 'var(--btn-bg)' }}
                >
                  <div className="flex items-center gap-1">
                    <span>{title} ≤</span>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={pulseCfg[minKey]}
                      onChange={(e) =>
                        setPulseCfg((c) => ({
                          ...c,
                          [minKey]: Math.max(1, Number(e.target.value) || 1),
                        }))
                      }
                      className="w-12 px-1 py-0.5 rounded font-mono text-xs text-center outline-none"
                      style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
                    />
                    <span>分钟</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <span style={{ color: 'var(--text-muted)' }}>每</span>
                    <input
                      type="number"
                      min={3}
                      max={1800}
                      value={pulseCfg[secKey]}
                      onChange={(e) =>
                        setPulseCfg((c) => ({
                          ...c,
                          [secKey]: Math.max(3, Number(e.target.value) || 10),
                        }))
                      }
                      className="w-14 px-1 py-0.5 rounded font-mono text-xs text-center outline-none"
                      style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
                    />
                    <span>秒</span>
                  </div>
                </div>
              ))}

              <div
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg"
                style={{ background: 'var(--btn-bg)' }}
              >
                <span style={{ color: 'var(--danger)' }}>已超期（持续温和提醒）</span>
                <div className="flex items-center gap-1">
                  <span style={{ color: 'var(--text-muted)' }}>每</span>
                  <input
                    type="number"
                    min={5}
                    max={1800}
                    value={pulseCfg.overdue_interval_sec}
                    onChange={(e) =>
                      setPulseCfg((c) => ({
                        ...c,
                        overdue_interval_sec: Math.max(5, Number(e.target.value) || 60),
                      }))
                    }
                    className="w-14 px-1 py-0.5 rounded font-mono text-xs text-center outline-none"
                    style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
                  />
                  <span>秒</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onPreviewPulse(pulseCfg.effect_style)}
                className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg font-medium"
                style={{ background: 'var(--btn-active-bg)', color: 'var(--btn-active-text)' }}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>立即预览当前动效</span>
              </button>
              <button
                type="button"
                onClick={() => setPulseCfg(DEFAULT_REMINDER_PULSE_CONFIG)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-medium"
                style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
                title="恢复默认阶梯（P0 30m/5m → 10m/1m → 5m/30s → 1m/10s → 超期/1m）"
              >
                <RotateCcw className="w-3 h-3" />
                <span>恢复默认</span>
              </button>
            </div>
          </section>

          {/* Daily Snapshot & Auto-Clean */}
          <section
            className="space-y-2.5 pt-3"
            style={{ borderTop: '1px solid var(--chip-border)' }}
          >
            <h3 className="font-semibold text-xs">每日定时快照与已完成清理</h3>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="text-[11px] mb-1" style={{ color: 'var(--text-muted)' }}>
                  每日自动快照时间
                </div>
                <input
                  type="time"
                  value={snapshotTime}
                  onChange={(e) => setSnapshotTime(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg font-mono text-xs outline-none"
                  style={{
                    background: 'var(--input-bg)',
                    border: '1px solid var(--input-border)',
                  }}
                />
              </div>
              <div>
                <div className="text-[11px] mb-1" style={{ color: 'var(--text-muted)' }}>
                  保留最近完成 (小时)
                </div>
                <input
                  type="number"
                  min={0}
                  max={72}
                  value={keepRecentHours}
                  onChange={(e) => setKeepRecentHours(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded-lg font-mono text-xs outline-none"
                  style={{
                    background: 'var(--input-bg)',
                    border: '1px solid var(--input-border)',
                  }}
                />
              </div>
            </div>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoCleanDone}
                onChange={(e) => setAutoCleanDone(e.target.checked)}
              />
              <span style={{ color: 'var(--text-secondary)' }}>
                每日快照提交成功后自动清理已完成待办（保证桌面清爽与极低内存）
              </span>
            </label>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="flex-1 py-2 rounded-xl font-semibold text-white disabled:opacity-50"
                style={{ background: 'var(--accent)' }}
              >
                {saving ? '保存中...' : '保存设置'}
              </button>
              <button
                type="button"
                onClick={() => void handleSeed()}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl font-medium"
                style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
                title="快速填入示例数据预览各分池冒泡与透明度效果"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>示例数据</span>
              </button>
            </div>

            {statusMsg && (
              <div className="text-[11px]" style={{ color: 'var(--success)' }}>
                {statusMsg}
              </div>
            )}
          </section>

          {/* Pools & Auto-Routing Rules */}
          <section
            className="space-y-2 pt-3"
            style={{ borderTop: '1px solid var(--chip-border)' }}
          >
            <h3 className="font-semibold text-xs">横向分池与自动路由规则 ({pools.length})</h3>
            <div className="space-y-2">
              {pools.map((pool) => (
                <PoolRowEditor
                  key={pool.id}
                  pool={pool}
                  canDelete={pools.length > 1}
                  onUpdate={onUpdatePool}
                  onDelete={onDeletePool}
                />
              ))}
            </div>

            <form
              onSubmit={handleAddPool}
              className="p-2.5 rounded-xl space-y-2"
              style={{ background: 'var(--btn-bg)', border: '1px dashed var(--chip-border)' }}
            >
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newPoolName}
                  onChange={(e) => setNewPoolName(e.target.value)}
                  placeholder="新增分池名称（如 学习）"
                  className="flex-1 px-2 py-1 rounded-lg text-xs outline-none"
                  style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
                />
                <div className="flex gap-1">
                  {PRESET_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setNewPoolColor(c)}
                      className="w-4 h-4 rounded-full"
                      style={{
                        background: c,
                        outline: newPoolColor === c ? '2px solid var(--text-primary)' : 'none',
                      }}
                    />
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={newPoolTags}
                  onChange={(e) => setNewPoolTags(e.target.value)}
                  placeholder="匹配标签（空格分隔）"
                  className="px-2 py-1 rounded-lg text-[11px] outline-none"
                  style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
                />
                <input
                  type="text"
                  value={newPoolKeywords}
                  onChange={(e) => setNewPoolKeywords(e.target.value)}
                  placeholder="匹配关键词（空格分隔）"
                  className="px-2 py-1 rounded-lg text-[11px] outline-none"
                  style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
                />
              </div>
              <button
                type="submit"
                disabled={!newPoolName.trim()}
                className="w-full inline-flex items-center justify-center gap-1 py-1.5 rounded-lg font-medium disabled:opacity-40"
                style={{ background: 'var(--btn-active-bg)', color: 'var(--btn-active-text)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>新增分池</span>
              </button>
            </form>
          </section>
        </div>

        <div
          className="px-4 py-2 text-[10.5px] flex justify-between"
          style={{ borderTop: '1px solid var(--chip-border)', color: 'var(--text-muted)' }}
        >
          <span>Bubble Todo v0.3.0 · Tauri 2 + SQLite WAL</span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void api.hideToTray()}
              className="hover:underline"
            >
              缩小至托盘
            </button>
            <button
              type="button"
              onClick={() => void api.exitApp()}
              className="hover:underline"
              style={{ color: 'var(--danger)' }}
            >
              退出程序
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const PoolRowEditor: React.FC<{
  pool: Pool;
  canDelete: boolean;
  onUpdate: (input: UpdatePoolInput) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}> = ({ pool, canDelete, onUpdate, onDelete }) => {
  const [tags, setTags] = useState(pool.match_tags.join(' '));
  const [keywords, setKeywords] = useState(pool.match_keywords.join(' '));
  const [dirty, setDirty] = useState(false);

  const save = async () => {
    await onUpdate({
      id: pool.id,
      match_tags: tags
        .split(/[\s,，]+/)
        .map((s) => s.trim())
        .filter(Boolean),
      match_keywords: keywords
        .split(/[\s,，]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    });
    setDirty(false);
  };

  return (
    <div
      className="p-2.5 rounded-xl space-y-1.5"
      style={{ background: 'var(--btn-bg)', border: '1px solid var(--chip-border)' }}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 font-semibold">
          <span className="w-2.5 h-2.5 rounded-full" style={{ background: pool.color }} />
          <span>{pool.name}</span>
          <span className="font-mono text-[10px] opacity-50">({pool.id})</span>
        </div>
        <div className="flex items-center gap-1">
          {dirty && (
            <button
              type="button"
              onClick={() => void save()}
              className="px-2 py-0.5 rounded-md text-[10.5px] font-semibold text-white"
              style={{ background: 'var(--accent)' }}
            >
              更新规则
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              onClick={() => void onDelete(pool.id)}
              className="p-1 rounded-md opacity-60 hover:opacity-100"
              style={{ color: 'var(--danger)' }}
              title="删除该分池"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <input
          type="text"
          value={tags}
          onChange={(e) => {
            setTags(e.target.value);
            setDirty(true);
          }}
          placeholder="匹配标签"
          className="px-2 py-1 rounded-lg text-[11px] outline-none"
          style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
        />
        <input
          type="text"
          value={keywords}
          onChange={(e) => {
            setKeywords(e.target.value);
            setDirty(true);
          }}
          placeholder="匹配关键词"
          className="px-2 py-1 rounded-lg text-[11px] outline-none"
          style={{ background: 'var(--input-bg)', border: '1px solid var(--input-border)' }}
        />
      </div>
    </div>
  );
};
