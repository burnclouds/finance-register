// The Name box of a new or edited account. It is never left blank: while it is being typed in, the default shows as its
// placeholder; on leaving it blank it is filled with the default. `held` keeps a name only where the user's own stands.

export function nameBox(control, { held, fallback, changed = () => {} }) {
  const standard = () => {
    const name = fallback();
    control.setAttribute('placeholder', name);
    return name;
  };
  control.addEventListener('input', () => {
    const own = held();
    if (control.value.trim()) own.name = control.value;
    else delete own.name;
    standard();
    changed();
  });
  const fill = () => {
    if (control.value.trim()) return;
    delete held().name;
    control.value = standard();
    changed();
  };
  control.addEventListener('blur', fill);
  control.addEventListener('change', fill);
  return {
    // Puts on show what stands, and returns it: the user's name, or else the default.
    draw() {
      const own = held().name?.trim() ? held().name : null;
      const name = standard();
      const shown = own ?? (document.activeElement === control && !control.value.trim() ? control.value : name);
      if (control.value !== shown) control.value = shown;
      return own ?? name;
    },
  };
}
