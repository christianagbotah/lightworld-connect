import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Lightworld Connect | One account. More ways online.',
  description: 'Prototype of a Ghana-first hybrid eSIM and cloud Wi-Fi connectivity platform by Lightworld Technologies Ltd.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
