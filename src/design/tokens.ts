export const light = {
  background: '#f5f5f5', surface: '#ffffff', surfaceSubtle: '#eaeaea', surfaceElevated: '#ffffff',
  textPrimary: '#111111', textSecondary: '#535353', textMuted: '#686868',
  actionPrimary: '#111111', actionForeground: '#ffffff', border: '#d9d9d9', borderStrong: '#999999',
  selection: '#b9b9b9',
  glass: 'rgba(255,255,255,0.84)', glassBorder: 'rgba(255,255,255,0.92)',
  shadow: '#000000', dark: false,
};

export const dark: typeof light = {
  background: '#121212', surface: '#1b1b1b', surfaceSubtle: '#2a2a2a', surfaceElevated: '#242424',
  textPrimary: '#f5f5f5', textSecondary: '#c1c1c1', textMuted: '#aaaaaa',
  actionPrimary: '#f5f5f5', actionForeground: '#111111', border: '#373737', borderStrong: '#777777',
  selection: '#575757',
  glass: 'rgba(29,29,29,0.86)', glassBorder: 'rgba(255,255,255,0.17)',
  shadow: '#000000', dark: true,
};

export const layout = { maxWidth: 800, gutter: 20, tabsHeight: 67, dockWidth: 520, glassRadius: 28 };
export type ColorTokens = typeof light;
