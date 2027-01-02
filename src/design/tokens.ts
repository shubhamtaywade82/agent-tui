import { detectTerminalCapabilities, type ColorLevel } from '@nemesis-oss/termina-core';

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

export function resolveTokens(colorLevel: ColorLevel, ascii = false): DesignTokens {
  const colors = colorLevel === 'truecolor'
    ? TRUECOLOR_COLORS
    : colorLevel === 'none'
      ? NO_COLORS
      : ANSI_COLORS;
  return {
    colorLevel,
    colors,
    glyphs: ascii ? ASCII_GLYPHS : UNICODE_GLYPHS,
  };
}

export function detectAppTokens(env: NodeJS.ProcessEnv = process.env): DesignTokens {
  const isCi = Boolean(env.CI && env.CI !== '0' && env.CI !== 'false');
  const caps = detectTerminalCapabilities(env, process.stdout, isCi);
  const ascii = env.TERM === 'dumb' || env.AGENT_TUI_ASCII === '1';
  return resolveTokens(caps.colorLevel, ascii);
}
