'use client';

import { Crown } from 'lucide-react';

import { Avatar, AvatarFallback, ScrollArea } from '@/components/ui/misc';
import { cn } from '@/lib/utils';
import { useRoomStore } from '@/stores/room.store';
import { useUserStore } from '@/stores/user.store';

const initials = (name: string): string =>
  name
    .split(' ')
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

/** Live presence list. Each participant is keyed by their identity colour. */
export const ParticipantList = (): React.JSX.Element => {
  const participants = useRoomStore((state) => state.participants);
  const selfId = useUserStore((state) => state.user?.id);

  const active = participants.filter((participant) => participant.isActive);

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex items-center justify-between px-1 pb-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          In this room
        </h2>
        <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-medium tabular-nums">
          {active.length}
        </span>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <ul className="space-y-1 pr-2">
          {active.length === 0 ? (
            <li className="px-1 py-2 text-sm text-muted-foreground">Connecting…</li>
          ) : null}

          {active.map((participant) => {
            const isSelf = participant.userId === selfId;

            return (
              <li
                key={participant.userId}
                className={cn(
                  'flex items-center gap-2.5 rounded-md px-1.5 py-1.5 transition-colors',
                  isSelf && 'bg-secondary/60',
                )}
              >
                <Avatar className="h-7 w-7 ring-2 ring-offset-1 ring-offset-card" style={{ ['--tw-ring-color' as string]: participant.color }}>
                  <AvatarFallback
                    style={{ backgroundColor: participant.color, color: '#fff' }}
                  >
                    {initials(participant.displayName)}
                  </AvatarFallback>
                </Avatar>

                <span className="min-w-0 flex-1 truncate text-sm">
                  {participant.displayName}
                  {isSelf ? <span className="ml-1 text-muted-foreground">(you)</span> : null}
                </span>

                {participant.role === 'OWNER' ? (
                  <Crown className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-label="Room owner" />
                ) : null}
              </li>
            );
          })}
        </ul>
      </ScrollArea>
    </div>
  );
};
