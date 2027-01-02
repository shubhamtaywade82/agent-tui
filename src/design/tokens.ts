import { detectTerminalCapabilities, type ColorLevel } from '@nemesis-oss/termina-core';

export type ThemePalette = 'slate' | 'phosphor';

export interface StatusGlyphs {
  readonly success: string;
  readonly warning: string;
  readonly error: string;
  readonly active: string;
  readonly queued: string;
  readonly unavailable: string;
}

export interface ColorTokens {
  readonly bgCanvas: string | undefined;
  readonly bgSurface: string | undefined;
  readonly bgElevated: string | undefined;
  readonly borderSubtle: string | undefined;
  readonly borderFocus: string | undefined;
  readonly primary: string | undefined;
  readonly secondary: string | undefined;
  readonly success: string | undefined;
  readonly warning: string | undefined;
  readonly error: string | undefined;
  readonly unknown: string | undefined;
  readonly textPrimary: string | undefined;
  readonly textMuted: string | undefined;
  readonly textInverse: string | undefined;
}

export interface CockpitAccentTokens {
  readonly green: string;
  readonly greenDim: string;
  readonly amber: string;
  readonly cyan: string;
  readonly magenta: string;
  readonly violet: string;
  readonly blue: string;
  readonly red: string;
  readonly muted: string;
  readonly dim: string;
}

export interface DesignTokens {
  readonly colorLevel: ColorLevel;
  readonly colors: ColorTokens;
  readonly glyphs: StatusGlyphs;
}

export const UNICODE_GLYPHS: StatusGlyphs = {
  success: '✓',
  warning: '⚠',
  error: '✗',
  active: '◉',
  queued: '○',
  unavailable: '◌',
};

export const ASCII_GLYPHS: StatusGlyphs = {
  success: '[OK]',
  warning: '[!]',
  error: '[X]',
  active: '>',
  queued: 'o',
  unavailable: '?',
};

export const SPINNER_FRAMES: readonly string[] = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

const TRUECOLOR_COLORS: ColorTokens = {
  bgCanvas: '#10141D',
  bgSurface: '#1B2331',
  bgElevated: '#242F42',
  borderSubtle: '#2D3A4F',
  borderFocus: '#A78BFA',
  primary: '#A78BFA',
  secondary: '#38BDF8',
  success: '#34D399',
  warning: '#FBBF24',
  error: '#FB7185',
  unknown: '#94A3B8',
  textPrimary: '#E6EDF7',
  textMuted: '#8FA0B8',
  textInverse: '#10141D',
};

export const PHOSPHOR_TRUECOLOR_COLORS: ColorTokens = {
  bgCanvas: '#030905',
  bgSurface: '#07120b',
  bgElevated: '#0b1c11',
  borderSubtle: '#123822',
  borderFocus: '#ffb02e',
  primary: '#3dff8b',
  secondary: '#39d7ff',
  success: '#3dff8b',
  warning: '#ffb02e',
  error: '#ff4d5e',
  unknown: '#5f8a70',
  textPrimary: '#cfe9d6',
  textMuted: '#5f8a70',
  textInverse: '#030905',
};

export const PHOSPHOR_ACCENTS: CockpitAccentTokens = {
  green: '#3dff8b',
  greenDim: '#27a35f',
  amber: '#ffb02e',
  cyan: '#39d7ff',
  magenta: '#ff5fd0',
  violet: '#b48bff',
  blue: '#7aa8ff',
  red: '#ff4d5e',
  muted: '#5f8a70',
  dim: '#38543f',
};

const ANSI_ACCENTS: CockpitAccentTokens = {
  green: 'green',
  greenDim: 'green',
  amber: 'yellow',
  cyan: 'cyan',
  magenta: 'magenta',
  violet: 'magenta',
  blue: 'blue',
  red: 'red',
  muted: 'gray',
  dim: 'gray',
};

const ANSI_COLORS: ColorTokens = {
  bgCanvas: undefined,
  bgSurface: undefined,
  bgElevated: 'blackBright',
  borderSubtle: 'gray',
  borderFocus: 'magenta',
  primary: 'magenta',
  secondary: 'cyan',
  success: 'green',
  warning: 'yellow',
  error: 'red',
  unknown: 'gray',
  textPrimary: 'white',
  textMuted: 'gray',
  textInverse: 'black',
};

const PHOSPHOR_ANSI_COLORS: ColorTokens = {
  ...ANSI_COLORS,
  borderFocus: 'yellow',
  primary: 'green',
  secondary: 'cyan',
};

const NO_COLORS: ColorTokens = {
  bgCanvas: undefined,
  bgSurface: undefined,
  bgElevated: undefined,
  borderSubtle: undefined,
  borderFocus: undefined,
  primary: undefined,
  secondary: undefined,
  success: undefined,
  warning: undefined,
  error: undefined,
  unknown: undefined,
  textPrimary: undefined,
  textMuted: undefined,
  textInverse: undefined,
};

export function resolveCockpitAccents(colorLevel: ColorLevel): CockpitAccentTokens {
  return colorLevel === 'truecolor' ? PHOSPHOR_ACCENTS : ANSI_ACCENTS;
}

export function resolveTokens(
  colorLevel: ColorLevel,
  ascii = false,
  palette: ThemePalette = 'slate',
): DesignTokens {
  const colors = colorLevel === 'truecolor'
    ? (palette === 'phosphor' ? PHOSPHOR_TRUECOLOR_COLORS : TRUECOLOR_COLORS)
    : colorLevel === 'none'
      ? NO_COLORS
      : (palette === 'phosphor' ? PHOSPHOR_ANSI_COLORS : ANSI_COLORS);
  return {
    colorLevel,
    colors,
    glyphs: ascii ? ASCII_GLYPHS : UNICODE_GLYPHS,
  };
}

export function detectAppTokens(
  env: NodeJS.ProcessEnv = process.env,
  palette: ThemePalette = env.AGENT_TUI_THEME === 'slate' ? 'slate' : 'phosphor',
): DesignTokens {
  const isCi = Boolean(env.CI && env.CI !== '0' && env.CI !== 'false');
  const caps = detectTerminalCapabilities(env, process.stdout, isCi);
  const ascii = env.TERM === 'dumb' || env.AGENT_TUI_ASCII === '1';
  return resolveTokens(caps.colorLevel, ascii, palette);
}
