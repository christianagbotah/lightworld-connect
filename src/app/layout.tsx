import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Lightworld Connect | One account. More ways online.',
  applicationName: 'Lightworld Connect — Development Preview',
  description: 'Prototype of a Ghana-first hybrid eSIM and cloud Wi-Fi connectivity platform by Lightworld Technologies Ltd. Demonstration only; no live telecom service.',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [{ url: '/icons/connect-192.png', sizes: '192x192', type: 'image/png' }],
    apple: [{ url: '/icons/connect-180.png', sizes: '180x180', type: 'image/png' }],
  },
  appleWebApp: { capable: true, title: 'LW Connect Demo', statusBarStyle: 'black-translucent' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#071722',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
