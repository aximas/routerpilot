// Sets the theme before the first paint, so a dark-theme user does not see a white flash.
// A separate file (not inline) so the page can run under a strict Content-Security-Policy.
try {
  var t = localStorage.getItem('routerpilot.theme');
  if (!t) t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
} catch (e) {}
