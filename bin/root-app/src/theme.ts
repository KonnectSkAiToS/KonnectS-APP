export type AppearanceTheme = 'light' | 'dark' | 'system' | 'eye-protection' | 'high-contrast';
export type FontScale = 'normal' | 'large' | 'xlarge';

const appearanceClasses: AppearanceTheme[] = ['dark', 'eye-protection', 'high-contrast'];
const fontScaleSizes: Record<FontScale, string> = {
  normal: '16px',
  large: '18.5px',
  xlarge: '21px',
};

export function applyAppearanceTheme(theme: AppearanceTheme) {
  const root = document.documentElement;
  root.classList.remove(...appearanceClasses);

  if (theme === 'system') {
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
      root.classList.add('dark');
    }
    return;
  }

  if (theme !== 'light') {
    root.classList.add(theme);
  }
}

export function applyFontScale(scale: FontScale) {
  document.documentElement.style.fontSize = fontScaleSizes[scale];
}

export function getAppearanceTheme(): AppearanceTheme {
  const theme = localStorage.getItem('appearance_theme');
  if (theme === 'dark' || theme === 'system' || theme === 'eye-protection' || theme === 'high-contrast') {
    return theme;
  }
  return 'light';
}

export function getFontScale(value: string | null): FontScale {
  if (value === 'large' || value === 'xlarge') return value;
  return 'normal';
}
