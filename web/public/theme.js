// Sets the theme before the first paint (Story 35.6, Epic 35 ADR-8). Without it the page is
// painted light until the app mounts. A classic script on our own origin, because the
// Content-Security-Policy refuses an inline one.
//
// It must choose what the app chooses: the cookie is read as in src/lib/cookies.ts and
// src/contexts/PreferencesContext.tsx, and the class and color-scheme are set as next-themes
// does. src/theme-script.test.tsx runs both over the same cookies.
(() => {
  // On any doubt the system's setting decides, and it must never throw
  let theme = 'system';
  try {
    for (const cookie of document.cookie.split('; ')) {
      const [name, ...value] = cookie.split('=');
      if (name !== 'vs_ui_prefs') continue;
      const stored = JSON.parse(decodeURIComponent(value.join('=')));
      if (['light', 'dark', 'system'].includes(stored?.theme)) theme = stored.theme;
      break;
    }
  } catch {
    // A damaged cookie, or none can be read
  }

  // next-themes starts from its own copy, which can differ from the cookie; it would then put
  // the other class back while the app mounts
  try {
    if (localStorage.getItem('theme') !== theme) localStorage.setItem('theme', theme);
  } catch {
    // Storage is blocked or full; next-themes copes with that too
  }

  let resolved = theme;
  if (theme === 'system') {
    resolved = 'light';
    try {
      if (window.matchMedia('(prefers-color-scheme: dark)').matches) resolved = 'dark';
    } catch {
      // The system's setting cannot be read
    }
  }

  const root = document.documentElement;
  root.classList.remove('light', 'dark');
  root.classList.add(resolved);
  root.style.colorScheme = resolved;
})();
