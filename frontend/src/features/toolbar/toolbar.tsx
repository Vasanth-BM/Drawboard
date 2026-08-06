'use client';

import { useCallback } from 'react';
import {
  Eraser,
  Highlighter,
  Maximize,
  Pencil,
  Redo2,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/misc';
import { Slider } from '@/components/ui/slider';
import { HintTooltip } from '@/components/ui/tooltip';
import { getCanvasEngine } from '@/features/canvas/engine-registry';
import { cn } from '@/lib/utils';
import { selectCanRedo, selectCanUndo, useCanvasStore } from '@/stores/canvas.store';
import { SWATCHES, useToolbarStore } from '@/stores/toolbar.store';
import type { DrawingToolName } from '@/types/contract';

interface ToolbarProps {
  orientation: 'vertical' | 'horizontal';
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
}

const TOOLS: Array<{ tool: DrawingToolName; label: string; shortcut: string; Icon: typeof Pencil }> = [
  { tool: 'PENCIL', label: 'Pencil', shortcut: 'P', Icon: Pencil },
  { tool: 'HIGHLIGHTER', label: 'Highlighter', shortcut: 'H', Icon: Highlighter },
  { tool: 'ERASER', label: 'Eraser', shortcut: 'E', Icon: Eraser },
];

/**
 * Tool palette.
 *
 * One component serves both layouts — a left rail on desktop and a bottom bar
 * on mobile — because the *controls* are identical and only their arrangement
 * differs. Two components would be two places to add the next tool to.
 *
 * Subscribes to narrow selectors (`canUndo`, `tool`, `color`) rather than the
 * whole store, so a stroke landing on the canvas does not re-render the palette.
 */
export const Toolbar = ({ orientation, onUndo, onRedo, onClear }: ToolbarProps): React.JSX.Element => {
  const tool = useToolbarStore((state) => state.tool);
  const color = useToolbarStore((state) => state.color);
  const brushSize = useToolbarStore((state) => state.brushSize);
  const setTool = useToolbarStore((state) => state.setTool);
  const setColor = useToolbarStore((state) => state.setColor);
  const setBrushSize = useToolbarStore((state) => state.setBrushSize);

  const canUndo = useCanvasStore(selectCanUndo);
  const canRedo = useCanvasStore(selectCanRedo);
  const zoom = useCanvasStore((state) => state.zoom);

  const isVertical = orientation === 'vertical';
  const tooltipSide = isVertical ? 'right' : 'top';

  const handleZoomIn = useCallback(() => getCanvasEngine()?.zoomIn(), []);
  const handleZoomOut = useCallback(() => getCanvasEngine()?.zoomOut(), []);
  const handleResetView = useCallback(() => getCanvasEngine()?.resetViewport(), []);

  return (
    <div
      className={cn(
        'flex gap-1.5 rounded-lg border border-border bg-card/95 p-2 shadow-lg backdrop-blur',
        isVertical
          ? // Capped and scrollable: on a short laptop screen the rail is taller
            // than the viewport, and the zoom controls at the bottom would
            // simply be unreachable.
            'max-h-[calc(100dvh-6rem)] flex-col items-center overflow-y-auto scrollbar-thin'
          : // Wraps rather than scrolls horizontally. On a phone the row is
            // wider than the screen, and hiding undo/redo behind a sideways
            // scroll buries the two controls people reach for most.
            'w-full flex-row flex-wrap items-center justify-center gap-x-2 gap-y-1.5',
      )}
      role="toolbar"
      aria-label="Drawing tools"
      aria-orientation={orientation}
    >
      <div className={cn('flex gap-1', isVertical ? 'flex-col' : 'flex-row items-center')}>
        {TOOLS.map(({ tool: value, label, shortcut, Icon }) => (
          <HintTooltip key={value} label={label} shortcut={shortcut} side={tooltipSide}>
            <Button
              variant={tool === value ? 'default' : 'ghost'}
              size="icon-sm"
              onClick={() => setTool(value)}
              aria-label={label}
              aria-pressed={tool === value}
            >
              <Icon />
            </Button>
          </HintTooltip>
        ))}
      </div>

      <Separator
        orientation={isVertical ? 'horizontal' : 'vertical'}
        className={isVertical ? 'my-0.5' : 'mx-0.5 hidden h-8 sm:block'}
      />

      {/* Colour swatches. A native colour input is offered alongside so the
          palette is a shortcut rather than a limit. */}
      <div className={cn('flex gap-1.5', isVertical ? 'flex-wrap justify-center' : 'items-center')}>
        {/* Four columns when vertical, so eight swatches take two rows rather
            than four — the rail has to share limited height with everything
            below it. */}
        <div className={cn('grid gap-1', isVertical ? 'grid-cols-4' : 'grid-flow-col')}>
          {SWATCHES.map((swatch) => (
            <button
              key={swatch}
              type="button"
              onClick={() => setColor(swatch)}
              aria-label={`Colour ${swatch}`}
              aria-pressed={color.toUpperCase() === swatch.toUpperCase()}
              className={cn(
                'h-5 w-5 rounded-full border transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                color.toUpperCase() === swatch.toUpperCase()
                  ? 'border-foreground ring-2 ring-ring ring-offset-1 ring-offset-card'
                  : 'border-border',
              )}
              style={{ backgroundColor: swatch }}
            />
          ))}
        </div>

        <HintTooltip label="Custom colour" side={tooltipSide}>
          <label className="relative h-5 w-5 cursor-pointer overflow-hidden rounded-full border border-border">
            <span
              className="block h-full w-full"
              style={{
                background: 'conic-gradient(#EF4444,#F59E0B,#10B981,#0EA5E9,#4F46E5,#EC4899,#EF4444)',
              }}
            />
            <input
              type="color"
              value={color}
              onChange={(event) => setColor(event.target.value.toUpperCase())}
              className="absolute inset-0 cursor-pointer opacity-0"
              aria-label="Pick a custom colour"
            />
          </label>
        </HintTooltip>
      </div>

      <Separator
        orientation={isVertical ? 'horizontal' : 'vertical'}
        className={isVertical ? 'my-0.5' : 'mx-0.5 hidden h-8 sm:block'}
      />

      {/* Brush size, with a live preview dot — a number alone gives no sense of
          how thick 12px actually is on this display. */}
      <div className={cn('flex items-center gap-1.5', isVertical ? 'w-full flex-col px-1' : 'min-w-[9rem]')}>
        <div className="flex h-5 w-6 shrink-0 items-center justify-center" aria-hidden>
          <span
            className="rounded-full bg-foreground transition-all"
            style={{
              width: `${Math.min(20, Math.max(3, brushSize))}px`,
              height: `${Math.min(20, Math.max(3, brushSize))}px`,
            }}
          />
        </div>
        <Slider
          value={[brushSize]}
          min={1}
          max={48}
          step={1}
          onValueChange={([value]) => setBrushSize(value)}
          aria-label="Brush size"
          className={isVertical ? 'w-full' : 'w-24'}
        />
      </div>

      <Separator
        orientation={isVertical ? 'horizontal' : 'vertical'}
        className={isVertical ? 'my-0.5' : 'mx-0.5 hidden h-8 sm:block'}
      />

      {/* History and zoom sit in rows of three even in the vertical rail: a
          single column of nine buttons is taller than a laptop viewport. */}
      <div className={cn('flex items-center gap-0.5', isVertical && 'justify-center')}>
        <HintTooltip label="Undo" shortcut="⌘Z" side={tooltipSide}>
          <Button variant="ghost" size="icon-sm" onClick={onUndo} disabled={!canUndo} aria-label="Undo">
            <Undo2 />
          </Button>
        </HintTooltip>

        <HintTooltip label="Redo" shortcut="⌘⇧Z" side={tooltipSide}>
          <Button variant="ghost" size="icon-sm" onClick={onRedo} disabled={!canRedo} aria-label="Redo">
            <Redo2 />
          </Button>
        </HintTooltip>

        <HintTooltip label="Clear board" side={tooltipSide}>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onClear}
            aria-label="Clear board"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 />
          </Button>
        </HintTooltip>
      </div>

      <Separator
        orientation={isVertical ? 'horizontal' : 'vertical'}
        className={isVertical ? 'my-0.5' : 'mx-0.5 hidden h-8 sm:block'}
      />

      <div className={cn('flex items-center gap-0.5', isVertical && 'justify-center')}>
        <HintTooltip label="Zoom out" shortcut="−" side={tooltipSide}>
          <Button variant="ghost" size="icon-sm" onClick={handleZoomOut} aria-label="Zoom out">
            <ZoomOut />
          </Button>
        </HintTooltip>

        {/* Doubles as the zoom readout, so the current level is always visible
            without spending a separate slot on it. */}
        <HintTooltip label={`Reset view (${Math.round(zoom * 100)}%)`} shortcut="0" side={tooltipSide}>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={handleResetView}
            aria-label={`Reset view, currently ${Math.round(zoom * 100)} percent`}
            className="tabular-nums text-[10px] font-semibold"
          >
            {zoom === 1 ? <Maximize /> : Math.round(zoom * 100)}
          </Button>
        </HintTooltip>

        <HintTooltip label="Zoom in" shortcut="+" side={tooltipSide}>
          <Button variant="ghost" size="icon-sm" onClick={handleZoomIn} aria-label="Zoom in">
            <ZoomIn />
          </Button>
        </HintTooltip>
      </div>
    </div>
  );
};
