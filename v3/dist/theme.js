// Classic (non-module) script loaded synchronously in <head> so the saved or system theme
// applies before first paint; app.js only handles the toggle afterwards.
(function () {
    let saved = null;
    try { saved = localStorage.getItem('ff-v3-theme'); } catch { /* storage blocked: follow the system */ }
    document.documentElement.dataset.theme = saved === 'dark' || saved === 'light' ? saved : (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
})();
