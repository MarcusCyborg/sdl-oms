'use client';

import { Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';

type Theme = 'light' | 'dark';

const LABELS: Record<Theme, string> = {
  light: 'Giao diện Sáng (bấm để chuyển sang Tối)',
  dark: 'Giao diện Tối (bấm để chuyển sang Sáng)',
};

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>('light');
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    try {
      const saved = localStorage.getItem('oms-theme');
      const initial: Theme = saved === 'dark' ? 'dark' : 'light';
      if (saved && saved !== initial) {
        localStorage.setItem('oms-theme', initial);
      }
      setTheme(initial);
      applyTheme(initial);
    } catch {
      applyTheme('light');
    }
  }, []);

  const toggleTheme = () => {
    const next: Theme = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    try {
      localStorage.setItem('oms-theme', next);
    } catch {
      // Bỏ qua nếu trình duyệt chặn storage
    }
    const root = document.documentElement;
    root.classList.add('theme-switching');
    applyTheme(next);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        root.classList.remove('theme-switching');
      });
    });
  };

  const Icon = !mounted || theme === 'light' ? Sun : Moon;
  const label = mounted ? LABELS[theme] : 'Đổi giao diện sáng/tối';

  return (
    <button
      type="button"
      className="icon-btn"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
    >
      <Icon size={17} strokeWidth={1.9} aria-hidden="true" />
    </button>
  );
}
