// Loaded by the desktop preload (macOS, Windows, Linux). Installs runtime UI chrome brand
// normalization (brand-text.cjs) on the official renderer, skipping the migration window.
(() => {
  if (typeof document === 'undefined' || typeof window === 'undefined' || window !== window.top) return;
  if (typeof location === 'object' && String(location?.pathname || '').endsWith('/migrate.html')) return;
  const brandText = require('./brand-text.cjs');
  const start = () => brandText.installBrandTextRebrand({ document });
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
