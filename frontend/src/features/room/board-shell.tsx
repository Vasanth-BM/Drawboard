'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2, Users } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Separator } from '@/components/ui/misc';
import { DrawingCanvas } from '@/features/canvas/drawing-canvas';
import { Toolbar } from '@/features/toolbar/toolbar';
import { useBoardSession } from '@/hooks/use-board-session';
import { useKeyboardShortcuts } from '@/hooks/use-keyboard-shortcuts';
import { cn } from '@/lib/utils';
import { useCanvasStore } from '@/stores/canvas.store';
import { useRoomStore } from '@/stores/room.store';
import { ConnectionBadge } from './connection-badge';
import { CursorOverlay } from './cursor-overlay';
import { ParticipantList } from './participant-list';
import { RoomInfo } from './room-info';

/**
 * The board screen.
 *
 * Responsive by *layout*, not by duplication: the same canvas, toolbar and
 * presence components render in both breakpoints. Desktop gets a persistent
 * sidebar and a vertical tool rail; mobile gets a full-bleed canvas, a
 * horizontal tool bar docked to the bottom (within thumb reach) and presence in
 * a sheet. Rendering two different component trees would double the surface
 * area for bugs that only appear at one size.
 */
export const BoardShell = ({ roomCode }: { roomCode: string }): React.JSX.Element => {
  const { undo, redo, clearBoard } = useBoardSession(roomCode);
  useKeyboardShortcuts({ onUndo: undo, onRedo: redo });

  const isJoining = useRoomStore((state) => state.isJoining);
  const closedReason = useRoomStore((state) => state.closedReason);
  const activeCount = useRoomStore((state) => state.room?.activeParticipantCount ?? 0);
  const isReplaying = useCanvasStore((state) => state.isReplaying);

  const [showParticipants, setShowParticipants] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const handleClear = useCallback(() => {
    clearBoard();
    setConfirmClear(false);
  }, [clearBoard]);

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-background">
      {/* ---------------------------------------------------------------- */}
      {/* Header                                                            */}
      {/* ---------------------------------------------------------------- */}
      <header className="z-30 flex h-14 shrink-0 items-center gap-3 border-b border-border bg-card px-3 sm:px-4">
        <Button variant="ghost" size="icon-sm" asChild aria-label="Back to home">
          <Link href="/">
            <ArrowLeft />
          </Link>
        </Button>

        <span className="font-mono text-sm font-bold tracking-[0.2em]">{roomCode}</span>

        <div className="ml-auto flex items-center gap-2">
          <ConnectionBadge />

          {/* Presence is a button on mobile (opens a sheet) and a static count
              on desktop, where the sidebar already shows the full list. */}
          <Button
            variant="outline"
            size="sm"
            className="lg:pointer-events-none"
            onClick={() => setShowParticipants(true)}
            aria-label={`${activeCount} participants`}
          >
            <Users />
            <span className="tabular-nums">{activeCount}</span>
          </Button>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        {/* -------------------------------------------------------------- */}
        {/* Desktop sidebar                                                 */}
        {/* -------------------------------------------------------------- */}
        <aside className="hidden w-64 shrink-0 flex-col gap-4 border-r border-border bg-card p-4 lg:flex">
          <RoomInfo />
          <Separator />
          <ParticipantList />
        </aside>

        {/* -------------------------------------------------------------- */}
        {/* Canvas                                                          */}
        {/* -------------------------------------------------------------- */}
        <main className="relative min-w-0 flex-1">
          <DrawingCanvas />
          <CursorOverlay />

          {/* Vertical tool rail — desktop */}
          <div className="pointer-events-none absolute inset-y-0 left-3 z-30 hidden items-center lg:flex">
            <div className="pointer-events-auto">
              <Toolbar
                orientation="vertical"
                onUndo={undo}
                onRedo={redo}
                onClear={() => setConfirmClear(true)}
              />
            </div>
          </div>

          {/* Bottom bar — mobile and tablet. `pb-[env(safe-area-inset-bottom)]`
              keeps it clear of the iOS home indicator. */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:hidden">
            <div className="pointer-events-auto">
              <Toolbar
                orientation="horizontal"
                onUndo={undo}
                onRedo={redo}
                onClear={() => setConfirmClear(true)}
              />
            </div>
          </div>

          {/* Blocking states ------------------------------------------------ */}
          <BoardOverlay
            show={isJoining || isReplaying}
            title={isJoining ? 'Joining board…' : 'Loading strokes…'}
            body="Replaying the board history."
            spinner
          />

          <BoardOverlay
            show={closedReason !== null}
            title={closedReason === 'expired' ? 'This board expired' : 'This board was deleted'}
            body={
              closedReason === 'expired'
                ? 'Boards are removed after a period of inactivity.'
                : 'The owner removed this board.'
            }
            action={
              <Button asChild>
                <Link href="/">Start a new board</Link>
              </Button>
            }
          />
        </main>
      </div>

      {/* ---------------------------------------------------------------- */}
      {/* Mobile presence sheet                                             */}
      {/* ---------------------------------------------------------------- */}
      <Dialog open={showParticipants} onOpenChange={setShowParticipants}>
        <DialogContent className="lg:hidden">
          <DialogHeader>
            <DialogTitle>Board</DialogTitle>
            <DialogDescription>Share the code below to invite others.</DialogDescription>
          </DialogHeader>
          <RoomInfo />
          <Separator />
          <div className="max-h-64">
            <ParticipantList />
          </div>
        </DialogContent>
      </Dialog>

      {/* ---------------------------------------------------------------- */}
      {/* Clear confirmation — destructive and shared, so never one click    */}
      {/* ---------------------------------------------------------------- */}
      <Dialog open={confirmClear} onOpenChange={setConfirmClear}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Clear the whole board?</DialogTitle>
            <DialogDescription>
              This removes every stroke for everyone in the room. It cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmClear(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleClear}>
              Clear board
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

const BoardOverlay = ({
  show,
  title,
  body,
  spinner = false,
  action,
}: {
  show: boolean;
  title: string;
  body: string;
  spinner?: boolean;
  action?: React.ReactNode;
}): React.JSX.Element | null => {
  if (!show) return null;

  return (
    <div
      className={cn(
        'absolute inset-0 z-40 flex flex-col items-center justify-center gap-3',
        'bg-background/85 backdrop-blur-sm',
      )}
      role="status"
      aria-live="polite"
    >
      {spinner ? <Loader2 className="h-6 w-6 animate-spin text-primary" /> : null}
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-xs text-center text-xs text-muted-foreground">{body}</p>
      {action}
    </div>
  );
};
