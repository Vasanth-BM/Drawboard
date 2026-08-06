'use client';

import { useCallback, useState } from 'react';
import { Check, Copy, Link2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { useCanvasStore } from '@/stores/canvas.store';
import { useRoomStore } from '@/stores/room.store';

/**
 * Room identity and the share affordance.
 *
 * The join code is the product's entire distribution mechanism, so it is shown
 * large, in a monospaced face with generous tracking (so `0`/`O` and `1`/`I`
 * are unambiguous when read aloud) and is copyable in one click.
 */
export const RoomInfo = (): React.JSX.Element => {
  const room = useRoomStore((state) => state.room);
  const strokeCount = useCanvasStore((state) => state.strokeCount);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);

  const copy = useCallback(async (value: string, kind: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      toast.success(kind === 'code' ? 'Room code copied' : 'Invite link copied');
      setTimeout(() => setCopied(null), 1_500);
    } catch {
      // The Clipboard API needs a secure context; on plain http over a LAN it
      // simply is not there, so tell the user rather than failing silently.
      toast.error('Could not copy — select the code and copy it manually');
    }
  }, []);

  if (!room) {
    return <div className="h-16 animate-pulse rounded-md bg-secondary/60" aria-hidden />;
  }

  return (
    <div className="space-y-3">
      <div>
        <h1 className="truncate text-base font-semibold" title={room.name}>
          {room.name}
        </h1>
        <p className="text-xs text-muted-foreground">
          {strokeCount} {strokeCount === 1 ? 'stroke' : 'strokes'}
        </p>
      </div>

      <div className="rounded-md border border-border bg-secondary/40 p-2.5">
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          Room code
        </p>
        <div className="flex items-center gap-2">
          <code className="flex-1 font-mono text-lg font-bold tracking-[0.2em]">{room.code}</code>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => void copy(room.code, 'code')}
            aria-label="Copy room code"
          >
            {copied === 'code' ? <Check className="text-emerald-500" /> : <Copy />}
          </Button>
        </div>
      </div>

      <Button
        variant="outline"
        size="sm"
        className="w-full"
        onClick={() => void copy(`${window.location.origin}/board/${room.code}`, 'link')}
      >
        {copied === 'link' ? <Check className="text-emerald-500" /> : <Link2 />}
        Copy invite link
      </Button>
    </div>
  );
};
