import type { Metadata, Viewport } from 'next';
import { Toaster } from 'sonner';

import { TooltipProvider } from '@/components/ui/tooltip';
import './globals.css';

export const metadata: Metadata = {
  title: 'DrawBoard — collaborative whiteboard',
  description:
    'A real-time collaborative drawing board. Share a code and sketch together, instantly.',
  applicationName: 'DrawBoard',
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Pinch-zooming the *page* would fight the canvas's own pinch-to-zoom and
  // leave the user unable to tell which one they are scaling.
  maximumScale: 1,
  userScalable: false,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#030712' },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>): React.JSX.Element {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-dvh bg-background font-sans antialiased">
        <TooltipProvider delayDuration={300}>{children}</TooltipProvider>
        <Toaster position="top-center" richColors closeButton duration={3500} />
      </body>
    </html>
  );
}
