import { Palette, Users, Zap } from 'lucide-react';

import { JoinForm } from '@/features/room/join-form';

const FEATURES = [
  {
    Icon: Zap,
    title: 'Instant sync',
    body: 'Strokes travel as vector events, not images — everyone sees the same ink within a frame.',
  },
  {
    Icon: Users,
    title: 'Live presence',
    body: 'See every collaborator’s cursor, name and colour as they draw.',
  },
  {
    Icon: Palette,
    title: 'Nothing to install',
    body: 'Share a six-character code. Mouse, trackpad, stylus and touch all work.',
  },
] as const;

/**
 * Landing page.
 *
 * A server component: it holds no state and ships no JavaScript of its own —
 * only the form below it is interactive.
 */
export default function HomePage(): React.JSX.Element {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col items-center justify-center gap-12 px-6 py-12 lg:flex-row lg:gap-20">
      <section className="w-full max-w-lg space-y-6">
        <div className="inline-flex items-center gap-2 rounded-full border border-border bg-secondary/50 px-3 py-1 text-xs font-medium text-muted-foreground">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
          </span>
          Real-time collaborative canvas
        </div>

        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
          Sketch together,
          <span className="block text-primary">in real time.</span>
        </h1>

        <p className="text-base leading-relaxed text-muted-foreground">
          A shared whiteboard that opens in a browser tab. Draw, erase and undo with your team —
          every change appears for everyone instantly, and the board is still there when you come
          back.
        </p>

        <ul className="space-y-4 pt-2">
          {FEATURES.map(({ Icon, title, body }) => (
            <li key={title} className="flex gap-3">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                <Icon className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-medium">{title}</p>
                <p className="text-sm text-muted-foreground">{body}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-sm sm:p-8">
        <JoinForm />
      </section>
    </main>
  );
}
