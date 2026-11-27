import type { MetadataRoute } from 'next';

// Installable *development preview*, not a mobile carrier, payment gateway or
// native Android/iOS package. No background sync or real connectivity access.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Lightworld Connect — Development Preview',
    short_name: 'LW Connect',
    description: 'Explore demonstration eSIM and Wi-Fi plans. No live data service, payment or activation is available.',
    start_url: '/?source=installed-preview',
    scope: '/',
    display: 'standalone',
    display_override: ['standalone'],
    background_color: '#07111f',
    theme_color: '#071722',
    orientation: 'any',
    lang: 'en-GH',
    categories: ['utilities', 'productivity'],
    icons: [
      { src: '/icons/connect-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/connect-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/connect-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
