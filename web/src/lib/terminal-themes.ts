import type { ITheme } from '@xterm/xterm';
import type { ConsoleSearchColors } from './console-search';

/**
 * Catppuccin Mocha theme for dark mode.
 * Colors aligned with the app's CSS theme variables.
 */
export const catppuccinMocha: ITheme = {
  background: '#181825', // --background (dark)
  foreground: '#cdd6f4', // --foreground (dark)
  cursor: '#f5e0dc', // rosewater
  cursorAccent: '#181825',
  selectionBackground: '#585b70', // --secondary (dark)
  selectionForeground: '#cdd6f4',
  black: '#45475a', // surface1
  red: '#f38ba8', // --destructive (dark)
  green: '#a6e3a1', // --chart-3 (dark)
  yellow: '#f9e2af',
  blue: '#89b4fa',
  magenta: '#cba6f7', // --primary (dark)
  cyan: '#89dceb', // --chart-2 (dark)
  white: '#bac2de',
  brightBlack: '#585b70',
  brightRed: '#f38ba8',
  brightGreen: '#a6e3a1',
  brightYellow: '#f9e2af',
  brightBlue: '#89b4fa',
  brightMagenta: '#cba6f7',
  brightCyan: '#89dceb',
  brightWhite: '#a6adc8', // --muted-foreground (dark)
};

/**
 * Catppuccin Latte theme for light mode.
 * Colors aligned with the app's CSS theme variables.
 * Latte's own green, yellow, blue, cyan and whites are too pale to read as text on the light
 * background, so those are darker shades of the same hues (WCAG AA, 4.5:1).
 */
export const catppuccinLatte: ITheme = {
  background: '#eff1f5', // --background (light)
  foreground: '#4c4f69', // --foreground (light)
  cursor: '#dc8a78', // rosewater
  cursorAccent: '#eff1f5',
  selectionBackground: '#ccd0da', // --secondary (light)
  selectionForeground: '#4c4f69',
  black: '#5c5f77',
  red: '#d20f39', // --destructive (light)
  green: '#2f7d20', // --chart-3 (light)
  yellow: '#8f5c08',
  blue: '#1a5ce0',
  magenta: '#8839ef', // --primary (light)
  cyan: '#02709e', // --chart-2 (light)
  white: '#696c82',
  brightBlack: '#696c82',
  brightRed: '#d20f39',
  brightGreen: '#2f7d20',
  brightYellow: '#8f5c08',
  brightBlue: '#1a5ce0',
  brightMagenta: '#8839ef',
  brightCyan: '#02709e',
  brightWhite: '#5c5f77', // subtext1
};

/**
 * Returns the appropriate terminal theme based on the mode.
 */
export function getTerminalTheme(mode: 'light' | 'dark'): ITheme {
  return mode === 'dark' ? catppuccinMocha : catppuccinLatte;
}

/**
 * The highlights of the console's search. The text has at least 4.5:1 on its highlight, a match
 * 3:1 against the background, and the active match 3:1 against the others.
 */
const SEARCH_COLORS: Record<'light' | 'dark', ConsoleSearchColors> = {
  dark: {
    match: { background: '#806316', foreground: '#ffffff' },
    active: { background: '#ffd9b8', foreground: '#11111b', outline: '#ffffff' },
  },
  light: {
    match: { background: '#b0810a', foreground: '#11111b' },
    active: { background: '#431a85', foreground: '#ffffff', outline: '#11111b' },
  },
};

/** The search's highlight colours in this theme. */
export function getSearchColors(mode: 'light' | 'dark'): ConsoleSearchColors {
  return SEARCH_COLORS[mode];
}
