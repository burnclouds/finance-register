const key = 'finance-register:theme';

export function themeChoice() {
  try {
    const choice = localStorage.getItem(key);
    return choice === 'light' || choice === 'dark' ? choice : 'system';
  } catch {
    return 'system';
  }
}

export function setThemeChoice(choice) {
  try {
    localStorage.setItem(key, choice);
  } catch {
    // The current page can still apply the choice.
  }
}

export function applyTheme(choice) {
  const root = document.documentElement;
  if (choice === 'light' || choice === 'dark') root.dataset.theme = choice;
  else delete root.dataset.theme;
}
