export const light = {
  background: '#f5f7fc', surface: '#ffffff', surfaceSubtle: '#ecf1fa', surfaceElevated: '#ffffff',
  textPrimary: '#172238', textSecondary: '#46536b', textMuted: '#57647a',
  actionPrimary: '#3662d4', actionForeground: '#ffffff', border: '#dbe2ee', borderStrong: '#76839b',
  focus: '#3662d4', selection: '#d6e3ff',
  successForeground: '#1c6844', successSurface: '#e4f5eb',
  warningForeground: '#7c490b', warningSurface: '#fff1d5',
  dangerForeground: '#a92f40', dangerSurface: '#ffebee',
  mapBackground: '#d9e9f8', mapLand: '#eaf4ed', mapBorder: '#687e78',
  glass: 'rgba(255,255,255,0.84)', glassBorder: 'rgba(255,255,255,0.92)',
  shadow: '#000000', dark: false,
};

export const dark: typeof light = {
  background: '#101827', surface: '#172235', surfaceSubtle: '#243148', surfaceElevated: '#1e2a3e',
  textPrimary: '#f0f4ff', textSecondary: '#c1cce0', textMuted: '#a9b6ce',
  actionPrimary: '#8baaff', actionForeground: '#142445', border: '#35435a', borderStrong: '#7889a4',
  focus: '#8baaff', selection: '#354d80',
  successForeground: '#94e4b5', successSurface: '#153a2b',
  warningForeground: '#ffcf83', warningSurface: '#3c2b16',
  dangerForeground: '#ffadb7', dangerSurface: '#48262f',
  mapBackground: '#1a2f48', mapLand: '#243a39', mapBorder: '#819d97',
  glass: 'rgba(23,34,53,0.86)', glassBorder: 'rgba(255,255,255,0.17)',
  shadow: '#000000', dark: true,
};

export const layout = { maxWidth: 800, gutter: 20, tabsHeight: 67, dockWidth: 520, glassRadius: 28 };
export type ColorTokens = typeof light;
