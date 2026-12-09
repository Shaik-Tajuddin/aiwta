'use client';

import { useEffect, useState } from 'react';

type Theme = 'light' | 'dark';

const STORAGE_KEY = 'aiwta-theme';

function readTheme(): Theme {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // ignore storage failures in private mode
  }
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>('light');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setTheme(readTheme());
    setReady(true);
  }, []);

  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';

  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label={ready ? label : 'Toggle color theme'}
      title={ready ? label : 'Toggle color theme'}
      onClick={() => {
        applyTheme(next);
        setTheme(next);
      }}
    >
      {theme === 'dark' ? (
        <svg viewBox="0 0 24 24" aria-hidden="true" className="ui-icon">
          <path
            fill="currentColor"
            d="M12 4.5a1 1 0 0 1 1 1V7a1 1 0 1 1-2 0V5.5a1 1 0 0 1 1-1Zm0 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm7.5-2.5a1 1 0 1 1 0-2H21a1 1 0 1 1 0 2h-1.5ZM3 12a1 1 0 0 1 1-1h1.5a1 1 0 1 1 0 2H4a1 1 0 0 1-1-1Zm13.95 5.45a1 1 0 0 1 1.4 0l1.06 1.06a1 1 0 1 1-1.4 1.4l-1.06-1.06a1 1 0 0 1 0-1.4ZM4.59 4.59a1 1 0 0 1 1.4 0L7.05 5.65a1 1 0 0 1-1.4 1.4L4.59 6a1 1 0 0 1 0-1.41Zm1.4 12.86a1 1 0 0 1 0 1.4L4.93 19.9a1 1 0 1 1-1.4-1.4l1.06-1.06a1 1 0 0 1 1.4 0Zm12.86-12.86a1 1 0 0 1 0 1.4l-1.06 1.06a1 1 0 1 1-1.4-1.4l1.06-1.06a1 1 0 0 1 1.4 0ZM12 17a1 1 0 0 1 1 1v1.5a1 1 0 1 1-2 0V18a1 1 0 0 1 1-1Z"
          />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden="true" className="ui-icon">
          <path
            fill="currentColor"
            d="M12.4 2.1a1 1 0 0 1 1.05.2 8.5 8.5 0 1 1-9.55 9.55 1 1 0 0 1 1.25-1.25 6.5 6.5 0 0 0 8.05-8.05 1 1 0 0 1-.75-1.45Z"
          />
        </svg>
      )}
    </button>
  );
}
