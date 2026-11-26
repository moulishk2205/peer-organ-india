// Applies the saved light/dark choice before the first paint (no flash). Public pages stay dark.
try {
  var t = localStorage.getItem('po-theme');
  if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
} catch (e) {}
