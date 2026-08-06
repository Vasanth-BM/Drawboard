'use client';

import { useCallback, useEffect, useRef } from 'react';
import { toast } from 'sonner';

import { getCanvasEngine } from '@/features/canvas/engine-registry';
import { apiClient } from '@/services/api.client';
import { socketClient } from '@/services/socket.client';
import { useCanvasStore } from '@/stores/canvas.store';
import { useRoomStore } from '@/stores/room.store';
import { useSocketStore } from '@/stores/socket.store';
import { useUserStore } from '@/stores/user.store';
import { ClientEvent, ServerEvent } from '@/types/contract';

interface BoardSessionActions {
  undo: () => void;
  redo: () => void;
  clearBoard: () => void;
  leave: () => void;
  resync: () => void;
}

/**
 * Owns the realtime session for one board.
 *
 * This is the seam between the transport and everything else: socket events in,
 * engine calls and store updates out. Components never subscribe to the socket
 * directly, which keeps a chatty connection from re-rendering the tree.
 *
 * Mounted once per board route.
 */
export const useBoardSession = (roomCode: string): BoardSessionActions => {
  // Read through refs inside socket handlers: subscribing to these stores would
  // re-register every listener on each state change, and re-registering during
  // an active stroke would drop events.
  const roomIdRef = useRef<string | null>(null);
  const selfIdRef = useRef<string | null>(null);
  const hasJoinedRef = useRef(false);

  const emitJoin = useCallback(() => {
    const { user, preferredName } = useUserStore.getState();

    socketClient.emit(ClientEvent.JOIN_ROOM, {
      roomCode,
      userId: user?.id,
      displayName: preferredName || user?.displayName,
      color: user?.color,
    });
  }, [roomCode]);

  const resync = useCallback(() => {
    const roomId = roomIdRef.current;
    if (!roomId) return;

    socketClient.emit(ClientEvent.SYNC_REQUEST, {
      roomId,
      sinceSequence: useCanvasStore.getState().sequence,
    });
  }, []);

  // ---------------------------------------------------------------------------
  // Connection + event wiring
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const socketStore = useSocketStore.getState();
    const roomStore = useRoomStore.getState();
    const canvasStore = useCanvasStore.getState();

    roomStore.setJoining(true);
    canvasStore.setReplaying(true);

    let cancelled = false;
    let detachListeners: (() => void) | null = null;

    const start = async (): Promise<void> => {
      // Obtain a signed identity first. Without it the server would still let
      // us in anonymously, but a token means our claimed user id is verified
      // rather than trusted — which is what protects our strokes and undo
      // history from being driven by another client.
      try {
        const { user, preferredName } = useUserStore.getState();
        const auth = await apiClient.authenticateAnonymous({
          userId: user?.id,
          displayName: preferredName || undefined,
        });

        if (cancelled) return;

        useUserStore.getState().setAccessToken(auth.accessToken);
        useUserStore.getState().setUser(auth.user);
        apiClient.setAccessToken(auth.accessToken);
        selfIdRef.current = auth.user.id;
      } catch {
        // A failed token request must not block the board: fall through and
        // connect unauthenticated rather than showing a dead end.
        if (cancelled) return;
      }

      if (cancelled) return;

      socketClient.connect({
        token: useUserStore.getState().accessToken,
        onStateChange: (status, detail) => {
          useSocketStore.getState().setStatus(status, detail);
          useSocketStore.getState().setSocketId(socketClient.id ?? null);
        },
        onLatency: (latencyMs) => useSocketStore.getState().setLatency(latencyMs),
        onReconnect: () => {
          useSocketStore.getState().registerReconnect();
          // Re-join first (the server has forgotten this socket), then ask for
          // everything that happened while we were away.
          emitJoin();
          resync();
        },
      });

      const unsubscribers: Array<() => void> = [];

      // --- Room lifecycle ----------------------------------------------------
      unsubscribers.push(
        socketClient.on(ServerEvent.ROOM_STATE, (payload) => {
          roomIdRef.current = payload.room.id;
          selfIdRef.current = payload.you.id;
          hasJoinedRef.current = true;

          useRoomStore.getState().setRoom(payload.room);
          useRoomStore.getState().setParticipants(payload.participants);
          useRoomStore.getState().setJoining(false);
          useRoomStore.getState().setJoinError(null);
          useUserStore.getState().setUser(payload.you);
        }),
      );

      unsubscribers.push(
        socketClient.on(ServerEvent.DRAWING_STATE, (payload) => {
          const engine = getCanvasEngine();
          // A rejoin replays the board from scratch, so the canvas is cleared
          // first — otherwise every stroke would be re-added on top of itself.
          engine?.clear();
          engine?.addStrokes(payload.strokes);

          useCanvasStore.getState().setSequence(payload.sequence);
          useCanvasStore.getState().setStrokeCount(payload.strokes.length);
          useCanvasStore.getState().setReplaying(false);
          useCanvasStore.getState().clearHistory();

          // Rebuild our own undo stack from the replay so undo works
          // immediately after a refresh rather than only for new strokes.
          const selfId = selfIdRef.current;
          if (selfId) {
            for (const stroke of payload.strokes) {
              if (stroke.userId === selfId) {
                useCanvasStore.getState().registerOwnStroke(stroke.id);
              }
            }
          }
        }),
      );

      unsubscribers.push(
        socketClient.on(ServerEvent.SYNC_RESPONSE, (payload) => {
          const engine = getCanvasEngine();
          engine?.removeStrokes(payload.removedStrokeIds);
          engine?.addStrokes(payload.strokes);

          for (const id of payload.removedStrokeIds) {
            useCanvasStore.getState().forgetStroke(id);
          }

          useCanvasStore.getState().setSequence(payload.sequence);
          useCanvasStore.getState().setStrokeCount(engine?.strokeCount ?? 0);
        }),
      );

      unsubscribers.push(
        socketClient.on(ServerEvent.USER_JOINED, (payload) => {
          useRoomStore.getState().addParticipant(payload.participant);
          useRoomStore.getState().setActiveCount(payload.activeParticipantCount);
          toast.info(`${payload.participant.displayName} joined`);
        }),
      );

      unsubscribers.push(
        socketClient.on(ServerEvent.USER_LEFT, (payload) => {
          useRoomStore.getState().removeParticipant(payload.userId);
          useRoomStore.getState().setActiveCount(payload.activeParticipantCount);
        }),
      );

      unsubscribers.push(
        socketClient.on(ServerEvent.ROOM_CLOSED, (payload) => {
          useRoomStore.getState().setClosed(payload.reason);
          toast.error(
            payload.reason === 'expired'
              ? 'This board expired after a period of inactivity.'
              : 'This board was deleted.',
          );
        }),
      );

      // --- Drawing -----------------------------------------------------------
      unsubscribers.push(
        socketClient.on(ServerEvent.DRAW_START, (payload) => {
          if (payload.userId === selfIdRef.current) return;

          getCanvasEngine()?.beginRemoteStroke(payload.strokeId, payload.userId, payload.point, {
            tool: payload.tool,
            color: payload.color,
            brushSize: payload.brushSize,
            opacity: payload.opacity,
          });
        }),
      );

      unsubscribers.push(
        socketClient.on(ServerEvent.DRAW_MOVE, (payload) => {
          if (payload.userId === selfIdRef.current) return;
          getCanvasEngine()?.appendRemoteStroke(payload.strokeId, payload.points);
        }),
      );

      unsubscribers.push(
        socketClient.on(ServerEvent.DRAW_END, (payload) => {
          useCanvasStore.getState().setSequence(payload.sequence);

          if (payload.userId === selfIdRef.current) {
            // Our own stroke was already committed optimistically; all we
            // needed from the server was its sequence number.
            return;
          }

          const engine = getCanvasEngine();
          const committed = engine?.commitRemoteStroke(payload.strokeId) ?? false;

          // We never saw this stroke start — we joined mid-stroke. Ask for the
          // geometry instead of leaving a gap on the board.
          if (!committed && !engine?.hasStroke(payload.strokeId)) {
            resync();
          }

          useCanvasStore.getState().setStrokeCount(engine?.strokeCount ?? 0);
        }),
      );

      unsubscribers.push(
        socketClient.on(ServerEvent.ERASE, (payload) => {
          const engine = getCanvasEngine();
          engine?.removeStrokes(payload.strokeIds);
          // An abandoned in-flight stroke is cancelled through the same event.
          for (const id of payload.strokeIds) {
            engine?.cancelRemoteStroke(id);
            useCanvasStore.getState().forgetStroke(id);
          }
          useCanvasStore.getState().setStrokeCount(engine?.strokeCount ?? 0);
        }),
      );

      // --- History -----------------------------------------------------------
      unsubscribers.push(
        socketClient.on(ServerEvent.UNDO, (payload) => {
          const engine = getCanvasEngine();
          engine?.removeStroke(payload.strokeId);

          if (payload.userId === selfIdRef.current) {
            useCanvasStore.getState().registerOwnUndo(payload.strokeId);
          }
          useCanvasStore.getState().setStrokeCount(engine?.strokeCount ?? 0);
        }),
      );

      unsubscribers.push(
        socketClient.on(ServerEvent.REDO, (payload) => {
          const engine = getCanvasEngine();
          engine?.addStroke(payload.stroke);

          if (payload.userId === selfIdRef.current) {
            useCanvasStore.getState().registerOwnRedo(payload.stroke.id);
          }
          useCanvasStore.getState().setStrokeCount(engine?.strokeCount ?? 0);
        }),
      );

      unsubscribers.push(
        socketClient.on(ServerEvent.CLEAR_BOARD, (payload) => {
          const engine = getCanvasEngine();
          engine?.clear();
          useCanvasStore.getState().clearHistory();
          useCanvasStore.getState().setStrokeCount(0);

          if (payload.userId !== selfIdRef.current) {
            toast.info('The board was cleared');
          }
        }),
      );

      // --- Presence ----------------------------------------------------------
      unsubscribers.push(
        socketClient.on(ServerEvent.CURSOR_UPDATE, (payload) => {
          if (payload.userId === selfIdRef.current) return;

          useRoomStore.getState().updateCursor({
            userId: payload.userId,
            displayName: payload.displayName,
            color: payload.color,
            x: payload.x,
            y: payload.y,
            visible: payload.visible,
            updatedAt: Date.now(),
          });
        }),
      );

      // --- Errors ------------------------------------------------------------
      unsubscribers.push(
        socketClient.on(ServerEvent.EXCEPTION, (payload) => {
          // "Nothing to undo" is a normal boundary condition, not a failure —
          // surfacing it as an error toast would be noise.
          if (payload.code === 'NOTHING_TO_UNDO' || payload.code === 'NOTHING_TO_REDO') return;

          useSocketStore.getState().setError(payload.message);
          toast.error(payload.message);
        }),
      );

      unsubscribers.push(
        socketClient.on(ServerEvent.CONNECTION_STATUS, (payload) => {
          useSocketStore.getState().setSocketId(payload.socketId);
        }),
      );

      // Join once connected. `connect` may already have fired by now.
      if (socketClient.isConnected) {
        emitJoin();
      } else {
        socketClient.instance?.once('connect', emitJoin);
      }

      detachListeners = () => {
        for (const unsubscribe of unsubscribers) unsubscribe();
      };
    };

    void start();

    return () => {
      cancelled = true;
      detachListeners?.();

      if (hasJoinedRef.current && roomIdRef.current) {
        socketClient.emit(ClientEvent.LEAVE_ROOM, { roomId: roomIdRef.current });
      }

      socketClient.disconnect();
      useRoomStore.getState().reset();
      useCanvasStore.getState().reset();
      useSocketStore.getState().reset();
      hasJoinedRef.current = false;
      roomIdRef.current = null;
    };
  }, [emitJoin, resync]);

  // ---------------------------------------------------------------------------
  // Stale cursor sweep
  // ---------------------------------------------------------------------------
  useEffect(() => {
    // A client that crashes never announces that its cursor is gone, so
    // anything not refreshed recently is dropped on a timer.
    const timer = setInterval(() => useRoomStore.getState().pruneStaleCursors(), 5_000);
    return () => clearInterval(timer);
  }, []);

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------
  const withRoom = useCallback((action: (roomId: string) => void) => {
    const roomId = roomIdRef.current;
    if (!roomId) return;
    action(roomId);
  }, []);

  const undo = useCallback(
    () => withRoom((roomId) => socketClient.emit(ClientEvent.UNDO, { roomId })),
    [withRoom],
  );

  const redo = useCallback(
    () => withRoom((roomId) => socketClient.emit(ClientEvent.REDO, { roomId })),
    [withRoom],
  );

  const clearBoard = useCallback(
    () => withRoom((roomId) => socketClient.emit(ClientEvent.CLEAR_BOARD, { roomId })),
    [withRoom],
  );

  const leave = useCallback(
    () => withRoom((roomId) => socketClient.emit(ClientEvent.LEAVE_ROOM, { roomId })),
    [withRoom],
  );

  return { undo, redo, clearBoard, leave, resync };
};
