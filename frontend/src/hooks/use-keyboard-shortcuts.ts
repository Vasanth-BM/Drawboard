'use client';

import { useEffect } from 'react';

import { getCanvasEngine } from '@/features/canvas/engine-registry';
import { useToolbarStore } from '@/stores/toolbar.store';

interface ShortcutHandlers {
  onUndo: () => void;
  onRedo: () => void;
}

/**
 * Global keyboard shortcuts for the board.
 *
 * Bound at the window rather than on the canvas: the canvas is not a focusable
 * element, so a user who just clicked a toolbar button would otherwise find
 * that ⌘Z stopped working.
 */
export const useKeyboardShortcuts = ({ onUndo, onRedo }: ShortcutHandlers): void => {
  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;

      // Never hijack keys while the user is typing — ⌘Z has to mean "undo my
      // typing" inside a text field, not "undo my drawing".
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      const modifier = event.metaKey || event.ctrlKey;

      if (modifier && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        // ⌘⇧Z and ⌘Y both mean redo, depending on the platform the user came
        // from; supporting both costs one condition.
        if (event.shiftKey) onRedo();
        else onUndo();
        return;
      }

      if (modifier && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        onRedo();
        return;
      }

      if (modifier) return;

      switch (event.key.toLowerCase()) {
        case 'p':
          useToolbarStore.getState().setTool('PENCIL');
          break;
        case 'h':
          useToolbarStore.getState().setTool('HIGHLIGHTER');
          break;
        case 'e':
          useToolbarStore.getState().setTool('ERASER');
          break;
        case '=':
        case '+':
          getCanvasEngine()?.zoomIn();
          break;
        case '-':
        case '_':
          getCanvasEngine()?.zoomOut();
          break;
        case '0':
          getCanvasEngine()?.resetViewport();
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onUndo, onRedo]);
};
