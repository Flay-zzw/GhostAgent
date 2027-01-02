const page = document.querySelector('[data-qq-revision]');

if (page) {
  async function checkStatus() {
    try {
      if (document.visibilityState === 'visible') {
        const response = await fetch('/qq/status.json', { signal: AbortSignal.timeout(5000) });
        if (response.ok) {
          const { revision } = await response.json();
          const edited = [...page.querySelectorAll('[data-qq-credentials] input:not([type="hidden"])')]
            .some(input => input.value !== input.defaultValue);
          if (revision !== page.dataset.qqRevision && !edited) {
            location.reload();
            return;
          }
        }
      }
    } catch {
      // Retry after a server restart or a transient network error.
    }
    setTimeout(checkStatus, 2000);
  }

  setTimeout(checkStatus, 2000);
  const copy = page.querySelector('[data-qq-copy]');
  copy?.addEventListener('click', async () => {
    const command = document.querySelector('#qq-binding-command');
    const status = page.querySelector('.qq-copy-status');
    try {
      await navigator.clipboard.writeText(command.textContent);
      status.textContent = '已复制绑定命令。';
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(command);
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = '已选中绑定命令，请手动复制。';
    }
    status.hidden = false;
  });
}
