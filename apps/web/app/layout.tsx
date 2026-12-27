import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';

// In the repository, so that a build needs no network. Latin subsets, variable weight.
const sans = localFont({
  src: './fonts/ibm-plex-sans-latin.woff2',
  weight: '400 700',
  variable: '--font-sans',
  fallback: ['ui-sans-serif', 'system-ui', 'sans-serif'],
  display: 'swap',
});

const mono = localFont({
  src: './fonts/jetbrains-mono-latin.woff2',
  weight: '400 600',
  variable: '--font-mono',
  fallback: ['ui-monospace', 'monospace'],
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'AI Web Test Architect',
  description: 'Evidence-backed Playwright test generation for one authorized webpage at a time.',
};

const themeInitScript = `
(() => {
  try {
    const key = 'aiwta-theme';
    const stored = localStorage.getItem(key);
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const theme = stored === 'light' || stored === 'dark' ? stored : prefersDark ? 'dark' : 'light';
    document.documentElement.classList.toggle('dark', theme === 'dark');
  } catch (_) {}
})();
`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
