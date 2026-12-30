const STORAGE_KEY = 'ghostagent-theme';
const root = document.documentElement;
const themeColor = document.querySelector('meta[name="theme-color"]');
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const themeButtons = [...document.querySelectorAll('[data-theme-choice]')];

let themeMode = root.dataset.themeMode || 'system';
if (!['light', 'dark', 'system'].includes(themeMode)) themeMode = 'system';

function resolveTheme(mode) {
  return mode === 'system' ? (darkQuery.matches ? 'dark' : 'light') : mode;
}

function applyTheme(mode) {
  const resolved = resolveTheme(mode);
  root.dataset.themeMode = mode;
  root.dataset.theme = resolved;
  if (themeColor) themeColor.content = resolved === 'dark' ? '#0b0e15' : '#f5f6fa';
  for (const button of themeButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.themeChoice === mode));
  }
}

function setTheme(nextMode, originEl) {
  const prevResolved = root.dataset.theme || resolveTheme(themeMode);
  const nextResolved = resolveTheme(nextMode);
  themeMode = nextMode;
  try {
    localStorage.setItem(STORAGE_KEY, nextMode);
  } catch {
    // Keep the chosen theme for this session when storage is unavailable.
  }

  const canAnimate = typeof document.startViewTransition === 'function'
    && !reducedMotion.matches
    && prevResolved !== nextResolved
    && originEl;

  if (!canAnimate) {
    applyTheme(nextMode);
    return;
  }

  const rect = originEl.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const maxRadius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));

  const transition = document.startViewTransition(() => {
    applyTheme(nextMode);
  });

  transition.ready.then(() => {
    root.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${maxRadius}px at ${x}px ${y}px)`] },
      { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', pseudoElement: '::view-transition-new(root)' }
    );
  }).catch(() => {});
}

applyTheme(themeMode);
for (const button of themeButtons) {
  button.addEventListener('click', () => {
    const choice = button.dataset.themeChoice;
    if (choice) setTheme(choice, button);
  });
}
darkQuery.addEventListener('change', () => {
  if (themeMode === 'system') applyTheme('system');
});

/* Mobile Navigation Drawer */
const narrow = matchMedia('(max-width: 900px)');
const sidebar = document.querySelector('#sidebar');
const navToggle = document.querySelector('[data-nav-toggle]');
const navClose = sidebar?.querySelector('button[data-nav-close]');
const main = document.querySelector('.workspace-main');
const skipLink = document.querySelector('.skip-link');
let drawerOpen = false;

function setDrawer(open) {
  drawerOpen = Boolean(open && narrow.matches && sidebar);
  document.body.classList.toggle('nav-open', drawerOpen);
  if (navToggle) navToggle.setAttribute('aria-expanded', String(drawerOpen));
  if (sidebar) sidebar.inert = narrow.matches && !drawerOpen;
  if (main) main.inert = drawerOpen;
  if (skipLink) skipLink.inert = drawerOpen;
}

function closeDrawer() {
  setDrawer(false);
  if (narrow.matches && navToggle) navToggle.focus();
}

setDrawer(false);
document.body.classList.add('has-interactions');
narrow.addEventListener('change', () => {
  const focusInSidebar = sidebar?.contains(document.activeElement);
  setDrawer(false);
  if (narrow.matches && focusInSidebar && navToggle) navToggle.focus();
});
navToggle?.addEventListener('click', () => {
  setDrawer(true);
  navClose?.focus();
});
for (const control of document.querySelectorAll('[data-nav-close]')) {
  control.addEventListener('click', closeDrawer);
}
sidebar?.addEventListener('click', event => {
  if (drawerOpen && event.target.closest('a')) closeDrawer();
});
document.addEventListener('keydown', event => {
  if (drawerOpen && event.key === 'Escape') closeDrawer();
});

/* Instant Hotspot Search Filter */
const search = document.querySelector('[data-hot-filter]');
if (search) {
  const items = [...document.querySelectorAll('[data-hot-item]')];
  const empty = document.querySelector('[data-hot-empty]');
  const count = document.querySelector('[data-hot-count]');
  const badge = document.querySelector('[data-hot-badge]');
  const clearBtn = document.querySelector('[data-hot-clear]');
  const total = items.length;

  const filterHot = () => {
    const query = search.value.trim();
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const visible = items.filter(item => {
      item.hidden = !words.every(word => (item.dataset.search || '').includes(word));
      return !item.hidden;
    });
    if (empty) empty.hidden = visible.length > 0;
    if (count) count.textContent = `${visible.length} 条热点`;
    if (badge) badge.textContent = words.length ? `${visible.length} / ${total} 条` : `${total} 条`;
    if (clearBtn) clearBtn.hidden = query.length === 0;
  };

  search.addEventListener('input', filterHot);
  search.addEventListener('keydown', event => {
    if (event.key === 'Escape' && search.value) {
      search.value = '';
      filterHot();
    }
  });
  clearBtn?.addEventListener('click', () => {
    search.value = '';
    filterHot();
    search.focus();
  });
  filterHot();
}

/* Live Review Form Preview & Character Limit Feedback */
for (const field of document.querySelectorAll('[data-char-limit]')) {
  const counter = document.querySelector(`[data-char-for="${field.name}"]`);
  const preview = document.querySelector(`[data-preview-field="${field.name}"]`);
  const updateCount = () => {
    if (!counter) return;
    counter.textContent = `${field.value.length} / ${field.maxLength}`;
    counter.classList.toggle('is-near', field.maxLength > 0 && field.value.length >= field.maxLength * 0.9);
  };
  updateCount();
  field.addEventListener('input', () => {
    updateCount();
    if (!preview) return;
    if (field.name.startsWith('body-')) {
      const paragraphs = field.value.split(/\r?\n\s*\r?\n/).map(text => {
        const paragraph = document.createElement('p');
        paragraph.textContent = text;
        return paragraph;
      });
      preview.replaceChildren(...paragraphs);
    } else {
      preview.textContent = field.value.trim() || '　';
    }
  });
}

/* Model Settings Dynamic Reasoning Efforts, Live Readout & Dirty State */
for (const fields of document.querySelectorAll('[data-model-fields]')) {
  const model = fields.querySelector('[data-model-select]');
  const choices = [...fields.querySelectorAll('.model-effort-choice input')];
  const ghost = fields.querySelector('[data-effort-ghost]');
  const activeModel = fields.querySelector('[data-active-model]');
  const activeEffort = fields.querySelector('[data-active-effort]');
  const summaryModel = fields.querySelector('[data-summary-model]');
  const summaryEffort = fields.querySelector('[data-summary-effort]');

  const syncReadout = () => {
    const modelLabel = model?.selectedOptions[0]?.textContent?.trim() || '跟随工具默认';
    const checked = choices.find(choice => choice.checked);
    const effortLabel = checked?.nextElementSibling?.textContent?.trim() || '自动';
    if (activeModel) activeModel.textContent = modelLabel;
    if (summaryModel) summaryModel.textContent = modelLabel;
    if (activeEffort) activeEffort.textContent = effortLabel;
    if (summaryEffort) summaryEffort.textContent = `推理强度：${effortLabel}`;
  };

  model?.addEventListener('change', () => {
    const allowed = (model.selectedOptions[0]?.dataset.efforts ?? '').split(' ').filter(Boolean);
    for (const choice of choices) {
      choice.disabled = Boolean(choice.value) && !allowed.includes(choice.value);
      choice.parentElement.hidden = choice.disabled;
    }
    if (!choices.some(choice => choice.checked && !choice.disabled)) choices[0].checked = true;
    if (ghost) ghost.hidden = allowed.length > 0;
    const help = !model.value ? 'pick' : allowed.length ? 'auto' : 'fixed';
    for (const note of fields.querySelectorAll('[data-effort-help]')) note.hidden = note.dataset.effortHelp !== help;
    syncReadout();
  });

  for (const choice of choices) choice.addEventListener('change', syncReadout);
}

const modelSettingsForm = document.querySelector('[data-model-settings-form]');
if (modelSettingsForm) {
  const values = () => new URLSearchParams(new FormData(modelSettingsForm)).toString();
  const initial = values();
  const dirty = modelSettingsForm.querySelector('[data-model-dirty]');
  const saved = modelSettingsForm.querySelector('[data-model-saved]');
  const wasSaved = Boolean(saved && !saved.hidden);
  modelSettingsForm.addEventListener('change', () => {
    const changed = values() !== initial;
    if (dirty) dirty.hidden = !changed;
    if (saved) saved.hidden = !wasSaved || changed;
  });
}
