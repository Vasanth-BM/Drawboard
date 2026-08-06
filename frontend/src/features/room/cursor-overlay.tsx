'use client';

import { useEffect, useRef, useState } from 'react';

import { getCanvasEngine } from '@/features/canvas/engine-registry';
import { useRoomStore } from '@/stores/room.store';

interface PositionedCursor {
  userId: string;
  displayName: string;
  color: string;
  left: number;
  top: number;
}

/**
 * Peer cursors, rendered as a DOM overlay above the canvas.
 *
 * Deliberately *not* drawn onto the canvas. Cursors move continuously and would
 * force a full canvas repaint on every peer's every pointer move; as absolutely
 * positioned elements they are composited by the browser instead, and the
 * canvas is left alone for actual ink.
 *
 * Positions are recomputed on an animation frame because they depend on the
 * viewport transform, which changes during pan and zoom without any cursor
 * event being received.
 */
export const CursorOverlay = (): React.JSX.Element => {
  const cursors = useRoomStore((state) => state.cursors);
  const [positioned, setPositioned] = useState<PositionedCursor[]>([]);
  const cursorsRef = useRef(cursors);
  cursorsRef.current = cursors;

  useEffect(() => {
    let frame = 0;

    const tick = (): void => {
      const engine = getCanvasEngine();

      if (engine) {
        const next: PositionedCursor[] = [];

        for (const cursor of Object.values(cursorsRef.current)) {
          if (!cursor.visible) continue;

          const point = engine.toViewportPoint({ x: cursor.x, y: cursor.y });
          next.push({
            userId: cursor.userId,
            displayName: cursor.displayName,
            color: cursor.color,
            left: point.x,
            top: point.y,
          });
        }

        setPositioned((previous) =>
          // Skip the state update when nothing moved — otherwise this would
          // re-render 60 times a second while the board sits idle.
          previous.length === next.length &&
          previous.every(
            (item, index) =>
              item.userId === next[index].userId &&
              Math.abs(item.left - next[index].left) < 0.5 &&
              Math.abs(item.top - next[index].top) < 0.5,
          )
            ? previous
            : next,
        );
      }

      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" aria-hidden>
      {positioned.map((cursor) => (
        <div
          key={cursor.userId}
          className="absolute transition-transform duration-75 ease-out will-change-transform"
          style={{ transform: `translate3d(${cursor.left}px, ${cursor.top}px, 0)` }}
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" className="drop-shadow-sm">
            <path
              d="M4 2.5 16.5 9.2l-5.6 1.2-2.4 5.3L4 2.5Z"
              fill={cursor.color}
              stroke="white"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
          </svg>
          <span
            className="ml-3 inline-block max-w-[10rem] truncate rounded-full px-2 py-0.5 text-[11px] font-medium text-white shadow-sm"
            style={{ backgroundColor: cursor.color }}
          >
            {cursor.displayName}
          </span>
        </div>
      ))}
    </div>
  );
};
