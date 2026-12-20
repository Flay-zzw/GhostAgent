const { collecting, workflow, revision } = document.body.dataset;
const interval = collecting === 'true' ? 1200 : 45_000;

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

setTimeout(checkStatus, interval);
