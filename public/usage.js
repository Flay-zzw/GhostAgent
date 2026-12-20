export function countdownLabel(resetAt, now = Date.now()) {
  const remaining = resetAt - now;
  if (remaining <= 0) return '已到重置时间';
  if (remaining < 60_000) return '不到 1 分钟';
  const minutes = Math.ceil(remaining / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes / 60) % 24;
  return [days && `${days} 天`, hours && `${hours} 小时`, minutes % 60 && `${minutes % 60} 分钟`].filter(Boolean).join(' ');
}

if (typeof document !== 'undefined') {
  let page = document.querySelector('[data-quota-revision]');
  if (page) {
    let timestamps = [...page.querySelectorAll('[data-reset-at]')];
    const refreshMs = Number(page.dataset.refreshMs);
    let busy = page.dataset.loading === 'true';
    let timer;
    let checking = false;
    const updateCountdowns = () => {
      for (const element of timestamps) {
        const label = countdownLabel(Number(element.dataset.resetAt));
        if (element.textContent !== label) element.textContent = label;
      }
    };

    async function updateOverview() {
      const response = await fetch('/usage/overview', { signal: AbortSignal.timeout(5000) });
      if (!response.ok) return;
      const html = new DOMParser().parseFromString(await response.text(), 'text/html');
      const updated = html.querySelector('[data-quota-view="overview"]');
      if (!updated) return;
      page.replaceWith(updated);
      page = updated;
      timestamps = [...page.querySelectorAll('[data-reset-at]')];
      updateCountdowns();
    }

    async function check() {
      if (checking || document.visibilityState === 'hidden') return;
      checking = true;
      clearTimeout(timer);
      try {
        const response = await fetch('/usage/status.json', { signal: AbortSignal.timeout(5000) });
        if (response.ok) {
          const { revision, loading } = await response.json();
          busy = loading;
          if (String(revision) !== page.dataset.quotaRevision) {
            if (page.dataset.quotaView === 'overview') await updateOverview();
            else location.reload();
          }
        }
      } catch {
        // Keep the displayed snapshot while the server reconnects.
      } finally {
        checking = false;
        timer = setTimeout(check, busy ? 1500 : refreshMs);
      }
    }

    timer = setTimeout(check, busy ? 1500 : refreshMs);
    setInterval(updateCountdowns, 1000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        updateCountdowns();
        void check();
      }
    });
  }
}
