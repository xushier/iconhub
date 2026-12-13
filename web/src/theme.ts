export type ThemeMode = 'dark' | 'light';

export interface Appearance {
  mode: ThemeMode;
  accent: string;
}

export const ACCENTS: Array<{ key: string; label: string; color: string }> = [
  { key: 'indigo', label: '靛蓝', color: '#6d8bff' },
  { key: 'violet', label: '紫罗兰', color: '#a78bfa' },
  { key: 'cyan', label: '青碧', color: '#22d3ee' },
  { key: 'emerald', label: '翡翠', color: '#34d399' },
  { key: 'amber', label: '琥珀', color: '#fbbf24' },
  { key: 'rose', label: '玫瑰', color: '#fb7185' },
  { key: 'slate', label: '石墨', color: '#94a3b8' },
];

const STORAGE_KEY = 'hd-icons:appearance';

function hexToRgb(hex: string) {
  let h = String(hex || '').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return {
    r: parseInt(h.slice(0, 2), 16) || 0,
    g: parseInt(h.slice(2, 4), 16) || 0,
    b: parseInt(h.slice(4, 6), 16) || 0,
  };
}

export function loadAppearance(): Appearance {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<Appearance>;
      return {
        mode: saved.mode === 'light' ? 'light' : 'dark',
        accent: /^#[0-9a-f]{6}$/i.test(saved.accent || '') ? saved.accent! : ACCENTS[0].color,
      };
    }
  } catch {
    /* ignore */
  }
  return { mode: 'dark', accent: ACCENTS[0].color };
}

export function applyAppearance(appearance: Appearance) {
  const { r, g, b } = hexToRgb(appearance.accent);
  const root = document.documentElement;
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  root.dataset.theme = appearance.mode;
  root.style.colorScheme = appearance.mode;
  root.style.setProperty('--accent', appearance.accent);
  root.style.setProperty('--accent-soft', `rgba(${r}, ${g}, ${b}, 0.16)`);
  root.style.setProperty('--accent-strong', `rgba(${r}, ${g}, ${b}, 0.34)`);
  root.style.setProperty('--accent-glow', `rgba(${r}, ${g}, ${b}, 0.42)`);
  root.style.setProperty('--accent-contrast', luminance > 0.6 ? '#0b0f17' : '#ffffff');
  root.style.setProperty('--accent-text', appearance.mode === 'light' ? `rgb(${Math.round(r * 0.72)}, ${Math.round(g * 0.72)}, ${Math.round(b * 0.72)})` : appearance.accent);
}

export function saveAppearance(appearance: Appearance) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appearance));
  } catch {
    /* ignore */
  }
  applyAppearance(appearance);
}
