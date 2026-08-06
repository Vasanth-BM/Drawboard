'use client';

import { useEffect, useRef } from 'react';

import { socketClient } from '@/services/socket.client';
import { useCanvasStore } from '@/stores/canvas.store';
import { useRoomStore } from '@/stores/room.store';
import { useSocketStore } from '@/stores/socket.store';
import { useToolbarStore } from '@/stores/toolbar.store';
import { ClientEvent } from '@/types/contract';
import { CanvasEngine } from './canvas-engine';
import { setCanvasEngine } from './engine-registry';

/** Cursor broadcasts are capped well below pointer frequency. */
const CURSOR_INTERVAL_MS = 40;

/**
 * Hosts the Fabric canvas and bridges local input to the socket.
 *
 * Renders exactly one element and then gets out of the way: the engine is
 * created once on mount and torn down on unmount, and nothing inside it ever
 * triggers a React render. Tool changes are read through `getState()` at the
 * moment of use rather than subscribed to, so switching colour mid-session does
 * not rebuild the canvas.
 */
export const DrawingCanvas = (): React.JSX.Element => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const roomIdRef = useRef<string | null>(null);
  const lastCursorAt = useRef(0);

  useEffect(() => {
    const element = canvasRef.current;
    const container = containerRef.current;
    if (!element || !container) return;

    const emitToRoom = <T,>(event: Parameters<typeof socketClient.emit>[0], payload: T): void => {
      const roomId = useRoomStore.getState().room?.id ?? null;
      roomIdRef.current = roomId;
      if (!roomId) return;
      socketClient.emit(event, { ...payload, roomId } as never);
    };

    const engine = new CanvasEngine(element, {
      getStyle: () => {
        const { tool, color, brushSize, opacity } = useToolbarStore.getState();
        return { tool, color, brushSize, opacity };
      },

      // Alt/⌥ upgrades the eraser to whole-stroke removal without occupying a
      // second toolbar slot — the same modifier convention as design tools.
      isObjectEraser: () => useToolbarStore.getState().objectEraserMode,

      // Input is refused while history is replaying or the socket is down:
      // strokes drawn then would be lost on the next resync, which looks to the
      // user like the application silently ate their work.
      isInteractive: () => {
        const { isReplaying } = useCanvasStore.getState();
        const { status } = useSocketStore.getState();
        const { closedReason } = useRoomStore.getState();
        return !isReplaying && status === 'connected' && closedReason === null;
      },

      callbacks: {
        onStrokeStart: (strokeId, point, style) =>
          emitToRoom(ClientEvent.DRAW_START, { strokeId, point, ...style }),

        onStrokePoints: (strokeId, points) =>
          emitToRoom(ClientEvent.DRAW_MOVE, { strokeId, points }),

        onStrokeEnd: (strokeId, points, style) => {
          emitToRoom(ClientEvent.DRAW_END, { strokeId, points, ...style });
          useCanvasStore.getState().registerOwnStroke(strokeId);
          useCanvasStore.getState().setStrokeCount(engine.strokeCount);
        },

        onEraseStrokes: (strokeIds) => {
          emitToRoom(ClientEvent.ERASE, { strokeIds });
          for (const id of strokeIds) useCanvasStore.getState().forgetStroke(id);
          useCanvasStore.getState().setStrokeCount(engine.strokeCount);
        },

        onPointerMove: (point) => {
          // Time-based throttle rather than rAF: cursors are a courtesy, and at
          // 60 Hz per participant they would dominate the socket's budget for
          // the events that actually matter.
          const now = Date.now();
          if (now - lastCursorAt.current < CURSOR_INTERVAL_MS) return;
          lastCursorAt.current = now;
          emitToRoom(ClientEvent.CURSOR_UPDATE, { x: point.x, y: point.y, visible: true });
        },

        onPointerLeave: () =>
          emitToRoom(ClientEvent.CURSOR_UPDATE, { x: 0, y: 0, visible: false }),

        onZoomChange: (zoom) => useCanvasStore.getState().setZoom(zoom),
      },
    });

    setCanvasEngine(engine);

    // -- Sizing ---------------------------------------------------------------
    // ResizeObserver rather than a window listener: the canvas also has to
    // react to the sidebar collapsing and to mobile browser chrome appearing.
    const applySize = (): void => {
      const { width, height } = container.getBoundingClientRect();
      engine.resize(Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)));
    };

    applySize();
    const observer = new ResizeObserver(applySize);
    observer.observe(container);

    // -- Keyboard -------------------------------------------------------------
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.code === 'Space' && !event.repeat) {
        // Space is also "scroll" to the browser; suppressing it is what makes
        // hold-to-pan usable.
        event.preventDefault();
        engine.setSpaceHeld(true);
        useCanvasStore.getState().setSpaceHeld(true);
      }

      if (event.key === 'Alt') {
        useToolbarStore.getState().setObjectEraserMode(true);
      }
    };

    const handleKeyUp = (event: KeyboardEvent): void => {
      if (event.code === 'Space') {
        engine.setSpaceHeld(false);
        useCanvasStore.getState().setSpaceHeld(false);
      }

      if (event.key === 'Alt') {
        useToolbarStore.getState().setObjectEraserMode(false);
      }
    };

    // Releasing a modifier while the tab is unfocused never produces a keyup,
    // which would leave the eraser stuck in object mode.
    const handleBlur = (): void => {
      engine.setSpaceHeld(false);
      useCanvasStore.getState().setSpaceHeld(false);
      useToolbarStore.getState().setObjectEraserMode(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);

    return () => {
      observer.disconnect();
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
      setCanvasEngine(null);
      void engine.dispose();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className="canvas-surface relative h-full w-full overflow-hidden bg-canvas"
      data-testid="canvas-host"
    >
      <canvas ref={canvasRef} />
    </div>
  );
};
