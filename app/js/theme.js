import * as theme from '../kit/theme.js';

const key = 'finance-register:theme';

export function themeChoice() {
  return theme.themeChoice(key);
}

export function setThemeChoice(choice) {
  theme.setThemeChoice(key, choice);
}

export function applyTheme(choice) {
  theme.applyTheme(choice);
}
