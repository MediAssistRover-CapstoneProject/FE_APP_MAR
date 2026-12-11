/** Giao diện ứng dụng MediAssist Staff. */

export const Colors = {
  hero: '#122A3A',
  heroSurface: '#174752',
  primaryAction: '#006B79',
  actionSurface: '#006B79',
  navigationDock: '#142837',
  darkRaised: '#245866',
  primary: '#006B79',
  primaryBrand: '#006B79',
  primaryLight: '#DFF2F2',
  primaryDark: '#005460',

  teal: '#007887',
  tealDark: '#006B79',
  emerald: '#087358',
  emeraldLight: '#E5F6EC',

  background: '#F3F7F9',
  surface: '#FFFFFF',
  surfaceMuted: '#F1F6F8',
  surfaceSubtle: '#F8FBFC',
  inputBackground: '#FFFFFF',
  inputBorder: '#B9CCD5',
  border: '#DAE5EA',

  textPrimary: '#122A3A',
  textSecondary: '#455F6E',
  textMuted: '#526B79',
  textInverse: '#FFFFFF',
  textInverseSecondary: '#CBDEE5',

  success: '#087358',
  successText: '#087358',
  successSurface: '#E5F6EC',
  progressAccent: '#158263',
  warning: '#8B5B08',
  warningText: '#805506',
  warningSurface: '#FFF4DF',
  danger: '#AC2742',
  dangerSurface: '#FFF0F2',
  error: '#AC2742',

  mapRoute: '#2563EB',
  stepInactive: '#DAE5EA',
  stepInactiveText: '#526B79',
};

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
};

export const BorderRadius = {
  sm: 8,
  md: 12,
  lg: 16,
  card: 15,
  hero: 22,
  xl: 24,
  pill: 999,
  full: 9999,
};

export const Typography = {
  display: { fontSize: 32, lineHeight: 40, fontWeight: '700' as const, color: Colors.textPrimary },
  h1: { fontSize: 26, lineHeight: 32, fontWeight: '700' as const, color: Colors.textPrimary },
  h2: { fontSize: 18, lineHeight: 25, fontWeight: '600' as const, color: Colors.textPrimary },
  h3: { fontSize: 16, lineHeight: 24, fontWeight: '600' as const, color: Colors.textPrimary },
  label: {
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '600' as const,
    color: Colors.textSecondary,
    letterSpacing: 0.2,
  },
  body: { fontSize: 15, lineHeight: 22, fontWeight: '400' as const, color: Colors.textPrimary },
  bodySecondary: { fontSize: 14, lineHeight: 21, fontWeight: '400' as const, color: Colors.textSecondary },
  field: { fontSize: 16, lineHeight: 22, fontWeight: '500' as const, color: Colors.textPrimary },
  caption: { fontSize: 12, lineHeight: 18, fontWeight: '500' as const, color: Colors.textMuted },
  helper: { fontSize: 13, lineHeight: 19, fontWeight: '400' as const, color: Colors.textSecondary },
};

export const Shadows = {
  card: {
    shadowColor: Colors.textPrimary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 1,
  },
  hero: {
    shadowColor: Colors.textPrimary,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.10,
    shadowRadius: 16,
    elevation: 6,
  },
  button: {
    shadowColor: Colors.textPrimary,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.06,
    shadowRadius: 3,
    elevation: 1,
  },
  dock: {
    shadowColor: Colors.textPrimary,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 10,
  },
  floating: {
    shadowColor: Colors.textPrimary,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.15,
    shadowRadius: 16,
    elevation: 8,
  },
  sm: {
    shadowColor: Colors.textPrimary,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  md: {
    shadowColor: Colors.textPrimary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 3,
  },
  lg: {
    shadowColor: Colors.textPrimary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
    elevation: 6,
  },
};
