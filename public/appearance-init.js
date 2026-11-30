(() => {
  const storageKey = 'pary:appearance-display';
  const system = window.matchMedia('(prefers-color-scheme: light)');
  let preference = 'glass:standard';
  function apply() {
    const [style, , mode] = preference.split(':');
    const light = mode === 'light' || (mode === 'system' && system.matches);
    document.documentElement.dataset.colorMode = light ? 'light' : 'dark';
    document.documentElement.dataset.visualStyle = style === 'classic' ? 'classic' : 'glass';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',
      light ? (style === 'classic' ? '#f6f7fb' : '#edecf8') : '#0b0d10');
  }
  function read() {
    try { preference = localStorage.getItem(storageKey) || 'glass:standard'; } catch { /* Keep the active mode. */ }
    apply();
  }
  read();
  document.addEventListener('DOMContentLoaded', apply, { once: true });
  window.addEventListener('pary-display', event => {
    if (typeof event.detail === 'string') { preference = event.detail; apply(); }
  });
  window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) read();
  });
  system.addEventListener('change', apply);
})();
