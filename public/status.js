const { collecting, revision } = document.body.dataset;

async function checkStatus() {
  try {
    const response = await fetch('/status.json');
    if (response.ok) {
      const status = await response.json();
      if (!status.running && String(status.revision) !== revision && document.visibilityState === 'visible') {
        location.reload();
        return;
      }
    }
  } catch {
    // The server may be restarting. Recheck on the same interval.
  }
  setTimeout(checkStatus, collecting === 'true' ? 1200 : 45_000);
}

setTimeout(checkStatus, collecting === 'true' ? 1200 : 45_000);
