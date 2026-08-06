import { notFound } from 'next/navigation';

import { BoardShell } from '@/features/room/board-shell';

const ROOM_CODE_PATTERN = /^[A-Z0-9]{6,8}$/;

interface BoardPageProps {
  params: Promise<{ code: string }>;
}

export const generateMetadata = async ({ params }: BoardPageProps) => {
  const { code } = await params;
  return {
    title: `Board ${code.toUpperCase()} — DrawBoard`,
    description: 'A shared drawing board. Join with the room code.',
    // Boards are private-by-obscurity: their only protection is that the code
    // is unguessable, so they must never be indexed.
    robots: { index: false, follow: false },
  };
};

/**
 * Board route.
 *
 * A thin server component: it validates the code shape and hands off to the
 * client shell. The board itself cannot be server-rendered in any useful way —
 * its content lives on a WebSocket, and a canvas has no HTML representation.
 */
export default async function BoardPage({ params }: BoardPageProps): Promise<React.JSX.Element> {
  const { code } = await params;
  const normalized = decodeURIComponent(code).toUpperCase().replace(/[^A-Z0-9]/g, '');

  // Reject malformed codes here rather than letting the client open a socket
  // and fail: a 404 is the honest answer for a URL that can never resolve.
  if (!ROOM_CODE_PATTERN.test(normalized)) {
    notFound();
  }

  return <BoardShell roomCode={normalized} />;
}
