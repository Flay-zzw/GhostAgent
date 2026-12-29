const { collecting, workflow, revision } = document.body.dataset;
const interval = collecting === 'true' ? 1200 : 45_000;
let progress = document.querySelector('[data-progress-url]');
let lastProgressHtml;

function updateElapsed() {
  for (const elapsed of progress.querySelectorAll('[data-started-at]')) {
    const seconds = Math.max(0, Math.floor((Date.now() - Number(elapsed.dataset.startedAt)) / 1000));
    elapsed.textContent = seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
  }
}

async function checkProgress() {
  try {
    const response = await fetch(progress.dataset.progressUrl);
    if (response.ok) {
      const status = await response.json();
      if (!status.working || (status.draftReady && progress.dataset.draftReady !== 'true')) {
        if (document.visibilityState === 'visible') location.reload();
        else setTimeout(checkProgress, interval);
        return;
      }
      if (status.html !== lastProgressHtml) {
        const open = new Set([...progress.querySelectorAll('details[open]')].map(item => item.dataset.attemptHistory));
        const template = document.createElement('template');
        template.innerHTML = status.html;
        const updated = template.content.firstElementChild;
        for (const item of updated.querySelectorAll('details')) item.open = open.has(item.dataset.attemptHistory);
        progress.replaceWith(updated);
        progress = updated;
        lastProgressHtml = status.html;
        const badge = document.querySelector('[data-article-state]');
        badge.textContent = status.label;
        badge.className = `tag tag-${status.state}`;
        updateElapsed();
      }
    }
  } catch {
    // The server may be restarting. Recheck on the same interval.
  }
  setTimeout(checkProgress, interval);
}

async function checkStatus() {
  try {
    const response = await fetch('/status.json');
    if (response.ok) {
      const status = await response.json();
      if ((workflow === 'true' || !status.running) && String(status.revision) !== revision && document.visibilityState === 'visible') {
        location.reload();
        return;
      }
    }
  } catch {
    // The server may be restarting. Recheck on the same interval.
  }
  setTimeout(checkStatus, interval);
}

if (progress) {
  updateElapsed();
  setInterval(updateElapsed, 1000);
  setTimeout(checkProgress, interval);
} else {
  setTimeout(checkStatus, interval);
}
