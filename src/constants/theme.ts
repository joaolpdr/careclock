/**
 * Tokens visuais do CareClock (mesmos do mockup aprovado: .claude/previews/careclock-telas.html).
 */

import '@/global.css';

import { Platform } from 'react-native';

/**
 * Identidade: "o quadro de remédios da geladeira, agora no bolso".
 * Fundo de papel quente, texto cor de tinta, verde-garrafa como marca e um amarelo
 * de marca-texto reservado para o que importa agora (a próxima dose).
 */
export const Colors = {
  light: {
    text: '#1C1A17',
    textSecondary: '#6B655C',
    background: '#FAF7F2',
    backgroundElement: '#F1ECE3',
    backgroundSelected: '#E6DFD3',
    surface: '#FFFFFF',
    border: '#E4DDD1',
    brand: '#1F5E4B',
    brandStrong: '#163F33',
    brandSoft: '#E3EEE8',
    onBrand: '#FFFFFF',
    highlight: '#FFE27A',
    warn: '#9A5507',
    warnSoft: '#FCEFD6',
    danger: '#B42318',
    dangerSoft: '#FCE6E2',
    info: '#2F55B3',
    infoSoft: '#E6ECFA',
    controlled: '#5B2BB5',
    controlledSoft: '#EEE6FC',
  },
  dark: {
    text: '#F3EFE8',
    textSecondary: '#B5ADA2',
    background: '#141210',
    backgroundElement: '#211E1A',
    backgroundSelected: '#2F2B26',
    surface: '#1B1916',
    border: '#34302A',
    brand: '#6FC4A6',
    brandStrong: '#A6E3CC',
    brandSoft: '#183329',
    onBrand: '#0B1A14',
    highlight: '#6B5712',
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

export const Radius = { sm: 12, md: 18, lg: 26, pill: 999 } as const;

/** Alvo de toque mínimo (RNF-08: ≥ 44 pt). */
export const MinTouch = 48;

export const MaxContentWidth = 640;
