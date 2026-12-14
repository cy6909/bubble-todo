import React, { useEffect, useState } from 'react';
import { Minimize2, Power, X } from 'lucide-react';

interface CloseConfirmModalProps {
  onChoose: (action: 'tray' | 'quit', remember: boolean) => Promise<void>;
  onCancel: () => void;
}

/**
 * Mounted-on-demand dialog shown when clicking Close / Alt+F4 while `close_action === 'ask'`.
 * Lets the user either minimize to the system tray or exit cleanly, with an optional "Remember my choice".
 */
export const CloseConfirmModal: React.FC<CloseConfirmModalProps> = ({
  onChoose,
  onCancel,
}) => {
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  const handleSelect = async (action: 'tray' | 'quit') => {
    if (busy) return;
    setBusy(true);
    try {
      await onChoose(action, remember);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="关闭窗口选项"
      className="fixed inset-0 z-[110] flex items-center justify-center p-3"
      style={{ background: 'rgba(0, 0, 0, 0.28)' }}
      onClick={onCancel}
    >
      <div
        className="glass-popover w-full max-w-[330px] p-4 space-y-3 text-xs"
        style={{ color: 'var(--text-primary)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="font-semibold text-sm">关闭 Bubble Todo</h3>
            <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
              选择缩小到系统托盘或直接退出（可在设置或右键托盘随时修改）
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-1 rounded-full shrink-0"
            style={{ background: 'var(--btn-bg)', color: 'var(--text-secondary)' }}
            aria-label="取消"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="space-y-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSelect('tray')}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left transition-transform active:scale-[0.99] disabled:opacity-50"
            style={{
              background: 'var(--btn-active-bg)',
              color: 'var(--btn-active-text)',
              border: '1px solid var(--accent)',
            }}
          >
            <Minimize2 className="w-4 h-4 shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold text-xs">缩小到系统托盘（推荐）</div>
              <div className="text-[10.5px] opacity-80">
                后台极低内存常驻并保留倒计时提醒，Alt+Space 随时唤出
              </div>
            </div>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSelect('quit')}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left transition-transform active:scale-[0.99] disabled:opacity-50"
            style={{
              background: 'rgba(217, 78, 65, 0.12)',
              color: 'var(--danger)',
              border: '1px solid rgba(217, 78, 65, 0.28)',
            }}
          >
            <Power className="w-4 h-4 shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold text-xs">直接关闭并退出程序</div>
              <div className="text-[10.5px] opacity-80">
                保存全部数据并完全结束进程
              </div>
            </div>
          </button>
        </div>

        <div
          className="flex items-center justify-between pt-1.5"
          style={{ borderTop: '1px solid var(--chip-border)' }}
        >
          <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px]">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            <span style={{ color: 'var(--text-secondary)' }}>记住我的选择，下次不再询问</span>
          </label>

          <button
            type="button"
            onClick={onCancel}
            className="px-2 py-1 rounded-lg text-[11px] font-medium"
            style={{ color: 'var(--text-muted)' }}
          >
            取消
          </button>
        </div>
      </div>
    </div>
  );
};
