try {
  if (localStorage.getItem('ghostagent-theme') === 'dark') {
    document.documentElement.dataset.theme = 'dark';
    document.querySelector('meta[name="theme-color"]').content = '#121b24';
  }
} catch {
  // The default theme is still available when storage is disabled.
}
