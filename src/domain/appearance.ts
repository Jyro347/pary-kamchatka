export type AppTheme = 'classic' | 'glass';
export type AppCorners = 'standard' | 'soft' | 'square';
export type ColorMode = 'light' | 'dark' | 'system';
export type Appearance = { theme: AppTheme; corners: AppCorners; mode: ColorMode };
export const designNames: Record<AppTheme, string> = { classic: 'Обычный', glass: 'Зеркальный' };

export function parseAppearance(value: string): Appearance {
  const [theme, corners, mode] = value.split(':');
  return {
    theme: theme === 'classic' ? 'classic' : 'glass',
    corners: corners === 'soft' || corners === 'square' ? corners : 'standard',
    mode: mode === 'light' || mode === 'system' ? mode : 'dark',
  };
}
