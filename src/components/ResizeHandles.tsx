import React from 'react';
import { isTauriRuntime } from '../lib/api';

type ResizeDirection =
  | 'East'
  | 'North'
  | 'NorthEast'
  | 'NorthWest'
  | 'South'
  | 'SouthEast'
  | 'SouthWest'
  | 'West';

async function startResize(direction: ResizeDirection) {
  if (!isTauriRuntime()) return;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().startResizeDragging(direction);
  } catch {
    // Ignore outside desktop runtime
  }
}

/**
 * 8-direction invisible resize handles for frameless transparent Windows desktop window.
 */
export const ResizeHandles: React.FC = React.memo(() => {
  if (!isTauriRuntime()) return null;

  const handle = (dir: ResizeDirection) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    void startResize(dir);
  };

  return (
    <>
      <div
        onMouseDown={handle('North')}
        className="fixed top-0 left-2 right-2 h-1.5 z-50 cursor-ns-resize"
      />
      <div
        onMouseDown={handle('South')}
        className="fixed bottom-0 left-2 right-2 h-1.5 z-50 cursor-ns-resize"
      />
      <div
        onMouseDown={handle('West')}
        className="fixed top-2 bottom-2 left-0 w-1.5 z-50 cursor-ew-resize"
      />
      <div
        onMouseDown={handle('East')}
        className="fixed top-2 bottom-2 right-0 w-1.5 z-50 cursor-ew-resize"
      />
      <div
        onMouseDown={handle('NorthWest')}
        className="fixed top-0 left-0 w-2.5 h-2.5 z-50 cursor-nwse-resize"
      />
      <div
        onMouseDown={handle('NorthEast')}
        className="fixed top-0 right-0 w-2.5 h-2.5 z-50 cursor-nesw-resize"
      />
      <div
        onMouseDown={handle('SouthWest')}
        className="fixed bottom-0 left-0 w-2.5 h-2.5 z-50 cursor-nesw-resize"
      />
      <div
        onMouseDown={handle('SouthEast')}
        className="fixed bottom-0 right-0 w-2.5 h-2.5 z-50 cursor-nwse-resize"
      />
    </>
  );
});

ResizeHandles.displayName = 'ResizeHandles';
