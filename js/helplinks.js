// Which help topic goes with which screen.

// By the screen's address; '' is a register, named by its account's ID.
export const SCREEN_HELP = {
  '': 'register', '#r/': 'reconcile', '#budget': 'budget', '#history': 'history', '#recurring': 'recurring',
  '#import': 'import', '#setup': 'budget-setup', '#match': 'transfers', '#payees': 'budget/how-to-name-and-categorise-payees', '#paychecks': 'paychecks',
};

// `screen` is the address of the screen on show, an account's ID, or '' for none.
export function helpHref(screen) {
  if (!screen) return 'help.html';
  const topic = SCREEN_HELP[screen.startsWith('#r/') ? '#r/' : screen.startsWith('#') ? screen : ''];
  return topic ? `help.html#t/${topic}` : 'help.html';
}
