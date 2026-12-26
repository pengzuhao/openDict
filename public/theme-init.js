(function () {
  try {
    var pref = localStorage.getItem('opendict-theme');
    var isDark =
      pref === 'dark' ||
      ((!pref || pref === 'system') &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (isDark) {
      document.documentElement.classList.add('dark');
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', '#111315');
    }
  } catch (e) {}
})();
