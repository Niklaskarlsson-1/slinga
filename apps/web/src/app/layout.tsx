import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Mono, IBM_Plex_Sans } from 'next/font/google';
import './globals.css';

const plex = IBM_Plex_Sans({ variable: '--font-plex', subsets: ['latin'], weight: ['400', '500', '600'], display: 'swap' });
const plexMono = IBM_Plex_Mono({ variable: '--font-plex-mono', subsets: ['latin'], weight: ['400', '500'], display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'Slinga', template: '%s · Slinga' },
  description: 'Ruttplanering och leveranser i realtid.',
};

export const viewport: Viewport = {
  themeColor: '#1b1b18',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="sv" className={`${plex.variable} ${plexMono.variable} antialiased`}>
      <body>{children}</body>
    </html>
  );
}
