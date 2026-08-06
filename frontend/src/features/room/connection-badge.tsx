'use client';

import { Loader2, Wifi, WifiOff } from 'lucide-react';

import { Badge } from '@/components/ui/misc';
import { useSocketStore } from '@/stores/socket.store';

/**
 * Live transport indicator.
 *
 * On a collaborative canvas the most disorienting failure is silent: your
 * strokes stop reaching anyone and nothing on screen says so. This makes the
 * connection state, and its latency, continuously visible.
 */
export const ConnectionBadge = (): React.JSX.Element => {
  const status = useSocketStore((state) => state.status);
  const latencyMs = useSocketStore((state) => state.latencyMs);

  if (status === 'connected') {
    return (
      <Badge variant="success" title={latencyMs ? `Round-trip ${latencyMs} ms` : undefined}>
        <Wifi className="h-3 w-3" />
        Live
        {latencyMs !== null ? (
          <span className="tabular-nums opacity-70">{latencyMs}ms</span>
        ) : null}
      </Badge>
    );
  }

  if (status === 'connecting' || status === 'reconnecting') {
    return (
      <Badge variant="warning">
        <Loader2 className="h-3 w-3 animate-spin" />
        {status === 'connecting' ? 'Connecting' : 'Reconnecting'}
      </Badge>
    );
  }

  return (
    <Badge variant="destructive">
      <WifiOff className="h-3 w-3" />
      Offline
    </Badge>
  );
};
