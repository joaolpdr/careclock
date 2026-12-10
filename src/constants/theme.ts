/**
 * Tokens visuais do CareClock (mesmos do mockup aprovado: .claude/previews/careclock-telas.html).
 */

import '@/global.css';

import { Platform } from 'react-native';

export const Colors = {
  light: {
    text: '#111316',
    textSecondary: '#60646C',
    background: '#FFFFFF',
    backgroundElement: '#F0F0F3',
    backgroundSelected: '#E0E1E6',
    border: '#E0E1E6',
    brand: '#0E7C66',
    brandStrong: '#0A5C4C',
    brandSoft: '#E2F3EE',
    onBrand: '#FFFFFF',
    warn: '#A15C07',
    warnSoft: '#FDF1D8',
    danger: '#B42318',
    dangerSoft: '#FDE7E4',
    info: '#2457C5',
    infoSoft: '#E5EDFC',
    controlled: '#5B2BB5',
    controlledSoft: '#EFE7FD',
  },
  dark: {
    text: '#F4F5F7',
    textSecondary: '#B0B4BA',
    background: '#0B0D10',
    backgroundElement: '#1C1E22',
    backgroundSelected: '#2E3135',
    border: '#2E3135',
    brand: '#3DBB9C',
    brandStrong: '#7FE0C6',
    brandSoft: '#123A31',
    onBrand: '#06140F',
    warn: '#F2B259',
    warnSoft: '#3A2A0E',
    danger: '#FF8A80',
    dangerSoft: '#3D1512',
    info: '#8EB1FF',
    infoSoft: '#162544',
    controlled: '#C7A9FF',
    controlledSoft: '#2A1E45',
  },
} as const;

export type ThemeColors = { [K in keyof typeof Colors.light]: string };
export type ThemeColor = keyof ThemeColors;

/** Cores para identificar cada pessoa (dependente) nas doses. */
export const ProfileColors = ['#0E7C66', '#7A4AD8', '#D0357B', '#E07A1F', '#2457C5'] as const;

export const Fonts = Platform.select({
  ios: { sans: 'system-ui', rounded: 'ui-rounded', mono: 'ui-monospace' },
  default: { sans: 'normal', rounded: 'normal', mono: 'monospace' },
  web: { sans: 'var(--font-display)', rounded: 'var(--font-rounded)', mono: 'var(--font-mono)' },
});

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const Radius = { sm: 10, md: 16, lg: 24, pill: 999 } as const;

/** Alvo de toque mínimo (RNF-08: ≥ 44 pt). */
export const MinTouch = 48;

export const MaxContentWidth = 640;
