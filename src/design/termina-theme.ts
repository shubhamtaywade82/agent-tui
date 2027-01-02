import { defaultTheme, extendTheme, type Theme } from '@nemesis-oss/termina-ui';
import type { InkUITheme } from '../components/ui/_core.js';
import type { DesignTokens } from './tokens.js';

export function buildTerminaTheme(tokens: DesignTokens): Theme {
  const { colors } = tokens;
  return extendTheme(defaultTheme, {
    components: {
      Badge: {
        styles: {
          label: () => ({
            color: colors.textInverse,
          }),
        },
      },
      Divider: {
        styles: {
          line: () => ({
            borderColor: colors.borderSubtle,
          }),
          title: () => ({
            color: colors.textMuted,
            bold: true,
          }),
        },
      },
      Tabs: {
        styles: {
          tab: ({ isActive }: { isActive?: boolean } = {}) => ({
            color: isActive ? colors.primary : colors.textMuted,
            bold: Boolean(isActive),
          }),
        },
      },
    },
  });
}

export function buildLegacyTheme(tokens: DesignTokens): InkUITheme {
  const { colors } = tokens;
  return {
    colors: {
      primary: colors.primary ?? 'white',
      secondary: colors.secondary ?? 'white',
      success: colors.success ?? 'white',
      warning: colors.warning ?? 'white',
      error: colors.error ?? 'white',
      info: colors.secondary ?? 'white',
      muted: colors.textMuted ?? 'white',
      text: colors.textPrimary ?? 'white',
      textInverse: colors.textInverse ?? 'black',
      border: colors.borderSubtle ?? 'white',
      focus: colors.borderFocus ?? 'white',
      selection: colors.primary ?? 'white',
    },
    border: 'rounded',
  };
}
