import { detectAppTokens, resolveCockpitAccents, resolveTokens } from './design/tokens.js';
import { buildLegacyTheme, buildTerminaTheme } from './design/termina-theme.js';

export const appTokens = detectAppTokens();
export const appAccents = resolveCockpitAccents(appTokens.colorLevel);
export const appTerminaTheme = buildTerminaTheme(appTokens);

// Unified legacy shape backed by the single Termina token source.
export const myTheme = {
  ...buildLegacyTheme(appTokens),
  spacing: {
    small: 1,
    medium: 2,
    large: 3,
  },
};

export const lightTheme = {
  ...buildLegacyTheme(resolveTokens('ansi16')),
  border: 'single' as const,
};
