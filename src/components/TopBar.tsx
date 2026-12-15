import React, { useEffect, useRef, useState } from 'react';
import {
  Droplet,
  EyeOff,
  MoreHorizontal,
  Moon,
  Pin,
  Search,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import type { AppSettings, ThemeStyle } from '../types';
import { isTauriRuntime } from '../lib/api';

interface TopBarProps {
  settings: AppSettings;
  windowMode?: 'main' | 'colleagues';
  windowFocused: boolean;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onTogglePin: () => void;
  onOpacityChange: (alpha: number) => void;
  onToggleTheme: (next: ThemeStyle) => void;
  onOpenAiDrawer: () => void;
  onOpenSettings: () => void;
  onPreviewAmbient: () => void;
  onRequestClose: () => void;
  onLockPopover: (locked: boolean) => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  settings,
  windowMode = 'main',
  windowFocused,
  searchQuery,
  onSearchChange,
  onTogglePin,
  onOpacityChange,
  onToggleTheme,
  onOpenAiDrawer,
  onOpenSettings,
  onPreviewAmbient,
  onRequestClose,
  onLockPopover,
}) => {
  const [showOpacity, setShowOpacity] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const opacityWrapRef = useRef<HTMLDivElement>(null);

  // Close transient opacity popover cleanly when clicking outside or switching to another window
  useEffect(() => {
    if (!windowFocused && showOpacity) {
      setShowOpacity(false);
      onLockPopover(false);
    }
  }, [onLockPopover, showOpacity, windowFocused]);

  useEffect(() => {
    if (!showOpacity) return;
    const onOutsideClick = (e: MouseEvent) => {
      if (opacityWrapRef.current && !opacityWrapRef.current.contains(e.target as Node)) {
        setShowOpacity(false);
        onLockPopover(false);
      }
    };
    window.addEventListener('mousedown', onOutsideClick);
    return () => window.removeEventListener('mousedown', onOutsideClick);
  }, [onLockPopover, showOpacity]);

  const isPastel = settings.theme_style === 'pastel-bubble';

  const handleMinimize = async () => {
    if (!isTauriRuntime()) return;
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      await getCurrentWindow().minimize();
    } catch {
      // ignore
    }
  };

  const isColleaguesWindow = windowMode === 'colleagues';
  const closeTooltip = isColleaguesWindow
    ? '关闭独立「同事便签」副窗口（不影响主便签）'
    : settings.close_action === 'tray'
    ? '缩小到系统托盘（Alt+Space 随时唤出）'
    : settings.close_action === 'quit'
    ? '关闭并退出 Bubble Todo'
    : '关闭（可选择缩小至托盘或退出程序）';

  const toggleOpacityPopover = () => {
    const next = !showOpacity;
    setShowOpacity(next);
    onLockPopover(next);
  };

  return (
    <div
      data-tauri-drag-region
      className="flex items-center justify-between gap-2 px-3.5 pt-2.5 pb-1.5 select-none"
    >
      {/* Left: Window Dots + Pin Pill + Brand Title */}
      <div className="flex items-center gap-2 min-w-0" data-tauri-drag-region>
        <div className="flex items-center gap-1.5 mr-0.5">
          <button
            type="button"
            onClick={onRequestClose}
            title={closeTooltip}
            aria-label="关闭窗口"
            className="group w-3 h-3 rounded-full flex items-center justify-center transition-transform hover:scale-110"
            style={{ background: '#EF7E74' }}
          >
            <X className="w-2 h-2 text-[#6E1A14] opacity-0 group-hover:opacity-100 transition-opacity" strokeWidth={3} />
          </button>
          <button
            type="button"
            onClick={handleMinimize}
            title="最小化"
            className="w-3 h-3 rounded-full transition-transform hover:scale-110"
            style={{ background: '#F0BC63' }}
          />
          <button
            type="button"
            onClick={onPreviewAmbient}
            title="立即进入静默桌面冒泡态"
            className="w-3 h-3 rounded-full transition-transform hover:scale-110"
            style={{ background: '#7AC696' }}
          />
        </div>

        <button
          type="button"
          onClick={onTogglePin}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 transition-all"
          style={
            settings.always_on_top
              ? {
                  background: 'var(--btn-active-bg)',
                  color: 'var(--btn-active-text)',
                }
              : {
                  background: 'var(--btn-bg)',
                  color: 'var(--text-secondary)',
                }
          }
          title={settings.always_on_top ? '取消窗口置顶' : '窗口置顶'}
        >
          <Pin className="w-3 h-3" />
          <span>置顶</span>
        </button>

        <div
          data-tauri-drag-region
          className="flex items-center gap-1.5 font-semibold text-sm tracking-tight truncate cursor-move"
          style={{ color: 'var(--text-primary)' }}
        >
          <span data-tauri-drag-region className="truncate">
            {isColleaguesWindow
              ? isPastel
                ? '同事便签 · 柔雾气泡'
                : '同事便签 · 暮色暖暗'
              : isPastel
              ? '多栏便签 · 柔雾气泡'
              : '多栏便签 · 暮色暖暗'}
          </span>
          <span
            data-tauri-drag-region
            className="inline-block w-2 h-2 rounded-full opacity-75 shrink-0"
            style={{
              background: isPastel
                ? 'linear-gradient(135deg, #E88B73, #6CA6DF)'
                : 'linear-gradient(135deg, #E87A5D, #E9A94B)',
            }}
          />
        </div>
      </div>

      {/* Right: Opacity + Theme Toggle + AI Summary + Search + Ambient + Settings */}
      <div className="flex items-center gap-1.5 shrink-0 relative">
        {/* Opacity trigger (Issue 1: named 不透明度 + true 100% solid option) */}
        <div ref={opacityWrapRef} className="relative">
          <button
            type="button"
            onClick={toggleOpacityPopover}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors"
            style={{
              background: showOpacity ? 'var(--btn-active-bg)' : 'var(--btn-bg)',
              color: showOpacity ? 'var(--btn-active-text)' : 'var(--text-secondary)',
            }}
            title="调节全局基础不透明度（100% 为完全不透明）"
          >
            <span>不透明度 {Math.round(settings.base_opacity * 100)}%</span>
            <Droplet className="w-3 h-3" />
          </button>

          {showOpacity && (
            <div
              className="glass-popover absolute right-0 top-8 w-56 p-3 z-50"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between text-[11px] mb-2">
                <span style={{ color: 'var(--text-secondary)' }}>全局基础不透明度</span>
                <span className="font-mono font-semibold" style={{ color: 'var(--accent)' }}>
                  {Math.round(settings.base_opacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.3}
                max={1}
                step={0.05}
                value={settings.base_opacity}
                onChange={(e) => onOpacityChange(Number(e.target.value))}
                className="bubble-slider w-full"
              />
              <div className="flex items-center justify-between text-[10px] mt-1.5" style={{ color: 'var(--text-muted)' }}>
                <span>30% 柔和</span>
                <button
                  type="button"
                  onClick={() => onOpacityChange(1)}
                  className="px-2 py-0.5 rounded-full font-medium transition-colors"
                  style={
                    settings.base_opacity >= 0.99
                      ? { background: 'var(--accent)', color: '#FFFFFF' }
                      : { background: 'var(--btn-bg)', color: 'var(--text-primary)' }
                  }
                >
                  100% 完全不透明
                </button>
              </div>
            </div>
          )}
        </div>

        {/* One-click Theme Toggle: Style D (pastel-bubble) <-> Style C (warm-dusk) */}
        <button
          type="button"
          onClick={() => onToggleTheme(isPastel ? 'warm-dusk' : 'pastel-bubble')}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors"
          style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
          title={isPastel ? '切换至风格 C：暮色暖暗' : '切换至风格 D：柔雾粉彩气泡'}
        >
          {isPastel ? <Moon className="w-3 h-3" /> : <Sun className="w-3 h-3" />}
          <span className="hidden sm:inline">{isPastel ? '暮色' : '柔雾'}</span>
        </button>

        {/* AI Summary / Snapshot History (main window only to keep colleague window ultra-clean) */}
        {!isColleaguesWindow && (
          <button
            type="button"
            onClick={onOpenAiDrawer}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors"
            style={{ background: 'var(--btn-bg)', color: 'var(--text-primary)' }}
            title="AI 每日小结、临期告警与历史快照回溯"
          >
            <Sparkles className="w-3 h-3" style={{ color: 'var(--accent)' }} />
            <span>AI 总结</span>
          </button>
        )}

        {/* Inline Search */}
        {showSearch ? (
          <div
            className="flex items-center gap-1 px-2 py-0.5 rounded-full text-xs"
            style={{
              background: 'var(--input-bg)',
              border: '1px solid var(--input-border)',
            }}
          >
            <Search className="w-3 h-3 opacity-60" />
            <input
              autoFocus
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="筛选..."
              className="w-24 bg-transparent outline-none text-xs"
              style={{ color: 'var(--text-primary)' }}
            />
            <button
              type="button"
              onClick={() => {
                onSearchChange('');
                setShowSearch(false);
              }}
              className="opacity-60 hover:opacity-100"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowSearch(true)}
            className="p-1.5 rounded-full transition-colors"
            style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
            title="搜索过滤待办"
          >
            <Search className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Quick Ambient Preview */}
        <button
          type="button"
          onClick={onPreviewAmbient}
          className="p-1.5 rounded-full transition-colors"
          style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
          title="立即进入静默桌面冒泡态"
        >
          <EyeOff className="w-3.5 h-3.5" />
        </button>

        {/* Settings & Pool Management */}
        <button
          type="button"
          onClick={onOpenSettings}
          className="p-1.5 rounded-full transition-colors"
          style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
          title="设置与自动分池规则"
        >
          <MoreHorizontal className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
