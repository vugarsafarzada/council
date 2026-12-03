// Council: applies the saved theme before the first paint. No saved value means "follow the system".
// Author: Vugar Safarzada
(() => {
  const system = matchMedia('(prefers-color-scheme: dark)');
  const read = () => { try { return localStorage.getItem('council.theme'); } catch { return null; } };
  const apply = () => {
    const saved = read();
    const dark = saved === 'dark' || (saved !== 'light' && system.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? '#272422' : '#f6f2ea';
  };
  window.councilTheme = {
    get: () => (['light', 'dark'].includes(read()) ? read() : 'system'),
    set(value) {
      try { value === 'system' ? localStorage.removeItem('council.theme') : localStorage.setItem('council.theme', value); } catch { /* storage may be blocked */ }
      apply();
    },
  };
  system.addEventListener('change', apply);
  apply();
})();
