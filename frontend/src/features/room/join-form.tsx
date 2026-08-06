'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { ArrowRight, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/misc';
import { ApiError, apiClient } from '@/services/api.client';
import { useUserStore } from '@/stores/user.store';

interface BoardFormValues {
  displayName: string;
  roomCode: string;
  roomName: string;
}

const ROOM_CODE_PATTERN = /^[A-Z0-9]{6,8}$/;

/**
 * Landing form: join an existing board, or start a new one.
 *
 * One React Hook Form instance backs both actions rather than two, because the
 * display name is shared between them — duplicating it would mean the user
 * typing their name into the "join" box and finding the "create" box empty.
 * Fields are uncontrolled, so typing never re-renders the page.
 */
export const JoinForm = (): React.JSX.Element => {
  const router = useRouter();
  const storedName = useUserStore((state) => state.preferredName);
  const [pending, setPending] = useState<'join' | 'create' | null>(null);

  const form = useForm<BoardFormValues>({
    defaultValues: { displayName: storedName, roomCode: '', roomName: '' },
    mode: 'onSubmit',
  });

  const rememberName = (): string => {
    const displayName = form.getValues('displayName').trim();
    useUserStore.getState().setPreferredName(displayName);
    return displayName;
  };

  const handleJoin = form.handleSubmit(async (values) => {
    const code = values.roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

    if (!ROOM_CODE_PATTERN.test(code)) {
      form.setError('roomCode', { message: 'Enter the 6–8 character code' });
      return;
    }

    setPending('join');
    rememberName();

    try {
      // Verify the code before navigating: routing to a dead board and showing
      // the failure there is worse than catching it in the field the user just
      // typed into.
      await apiClient.getRoom(code);
      router.push(`/board/${code}`);
    } catch (error) {
      setPending(null);

      if (error instanceof ApiError && error.isNotFound) {
        form.setError('roomCode', { message: 'No board with that code' });
        return;
      }

      toast.error(error instanceof ApiError ? error.message : 'Could not reach the server');
    }
  });

  const handleCreate = async (): Promise<void> => {
    setPending('create');
    const displayName = rememberName();

    try {
      const room = await apiClient.createRoom({
        name: form.getValues('roomName').trim() || 'Untitled board',
        ownerId: useUserStore.getState().user?.id,
        ownerDisplayName: displayName || undefined,
      });

      router.push(`/board/${room.code}`);
    } catch (error) {
      setPending(null);
      toast.error(error instanceof ApiError ? error.message : 'Could not create the board');
    }
  };

  return (
    <div className="w-full max-w-md space-y-6">
      <form onSubmit={handleJoin} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="displayName">Your name</Label>
          <Input
            id="displayName"
            placeholder="Ada Lovelace"
            autoComplete="nickname"
            maxLength={64}
            {...form.register('displayName', { maxLength: 64 })}
          />
          <p className="text-xs text-muted-foreground">
            Shown on your cursor. Leave it blank and we&apos;ll pick one for you.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="roomCode">Join with a code</Label>
          <div className="flex gap-2">
            <Input
              id="roomCode"
              placeholder="AB12CD"
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              maxLength={8}
              aria-invalid={Boolean(form.formState.errors.roomCode)}
              className="font-mono text-lg uppercase tracking-[0.25em]"
              {...form.register('roomCode')}
            />
            <Button type="submit" disabled={pending !== null} className="shrink-0">
              {pending === 'join' ? <Loader2 className="animate-spin" /> : <ArrowRight />}
              Join
            </Button>
          </div>
          {form.formState.errors.roomCode ? (
            <p role="alert" className="text-xs text-destructive">
              {form.formState.errors.roomCode.message}
            </p>
          ) : null}
        </div>
      </form>

      <div className="flex items-center gap-3">
        <Separator className="flex-1" />
        <span className="text-xs uppercase tracking-wide text-muted-foreground">or</span>
        <Separator className="flex-1" />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="roomName">Start a new board</Label>
        <div className="flex gap-2">
          <Input id="roomName" placeholder="Sprint 42 retro" maxLength={80} {...form.register('roomName')} />
          <Button
            type="button"
            variant="secondary"
            disabled={pending !== null}
            onClick={() => void handleCreate()}
            className="shrink-0"
          >
            {pending === 'create' ? <Loader2 className="animate-spin" /> : <Plus />}
            Create
          </Button>
        </div>
      </div>
    </div>
  );
};
