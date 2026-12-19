import type { MetadataRoute } from 'next';

/** Förarappen kan läggas på hemskärmen och öppnas som en egen app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Slinga – körlista',
    short_name: 'Slinga',
    description: 'Dagens leveranser för föraren, även utan täckning.',
    start_url: '/forare',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#f4f4f1',
    theme_color: '#1b1b18',
    lang: 'sv',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
      { src: '/icon-maskable.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' },
    ],
  };
}
