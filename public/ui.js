const themeToggle = document.querySelector('[data-theme-toggle]');
const themeColor = document.querySelector('meta[name="theme-color"]');
const root = document.documentElement;
let dark = root.dataset.theme === 'dark';

function showTheme() {
  root.dataset.theme = dark ? 'dark' : 'light';
  themeToggle.setAttribute('aria-pressed', String(dark));
  themeColor.content = dark ? '#121b24' : '#f1f5f7';
}

showTheme();
themeToggle.addEventListener('click', () => {
  dark = !dark;
  showTheme();
  try {
    localStorage.setItem('ghostagent-theme', root.dataset.theme);
  } catch {
    // Keep the selected theme for this page.
  }
});

const narrow = matchMedia('(max-width: 860px)');
const sidebar = document.querySelector('#sidebar');
const railToggle = document.querySelector('[data-rail-toggle]');
const railClose = sidebar.querySelector('button[data-rail-close]');
const main = document.querySelector('.workspace-main');
const skipLink = document.querySelector('.skip-link');
let railOpen = false;

function showRail(open) {
  railOpen = open && narrow.matches;
  document.body.classList.toggle('rail-open', railOpen);
  railToggle.setAttribute('aria-expanded', String(railOpen));
  sidebar.inert = narrow.matches && !railOpen;
  main.inert = railOpen;
  skipLink.inert = railOpen;
}

function closeRail() {
  showRail(false);
  if (narrow.matches) railToggle.focus();
}

showRail(false);
document.body.classList.add('has-interactions');
narrow.addEventListener('change', () => {
  const focusWasInSidebar = sidebar.contains(document.activeElement);
  showRail(false);
  if (narrow.matches && focusWasInSidebar) railToggle.focus();
});
railToggle.addEventListener('click', () => {
  showRail(true);
  railClose.focus();
});
for (const control of document.querySelectorAll('[data-rail-close]')) control.addEventListener('click', closeRail);
sidebar.addEventListener('click', event => {
  if (railOpen && event.target.closest('a')) closeRail();
});
document.addEventListener('keydown', event => {
  if (railOpen && event.key === 'Escape') closeRail();
});

const search = document.querySelector('[data-hot-filter]');
if (search) {
  const items = [...document.querySelectorAll('[data-hot-item]')];
  const empty = document.querySelector('[data-hot-empty]');
  const count = document.querySelector('[data-hot-count]');
  const filterHot = () => {
    const words = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const visible = items.filter(item => {
      item.hidden = !words.every(word => item.dataset.search.includes(word));
      return !item.hidden;
    });
    empty.hidden = visible.length > 0;
    count.textContent = `${visible.length} 条热点`;
  };
  search.addEventListener('input', filterHot);
  filterHot();
}

for (const field of document.querySelectorAll('[data-char-limit]')) {
  const counter = document.querySelector(`[data-char-for="${field.name}"]`);
  const preview = document.querySelector(`[data-preview-field="${field.name}"]`);
  field.addEventListener('input', () => {
    counter.textContent = `${field.value.length} / ${field.maxLength}`;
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

for (const fields of document.querySelectorAll('[data-model-fields]')) {
  const model = fields.querySelector('[data-model-select]');
  const choices = [...fields.querySelectorAll('.model-effort-choice input')];
  model.addEventListener('change', () => {
    const allowed = (model.selectedOptions[0]?.dataset.efforts ?? '').split(' ').filter(Boolean);
    for (const choice of choices) {
      choice.disabled = Boolean(choice.value) && !allowed.includes(choice.value);
      choice.parentElement.hidden = choice.disabled;
    }
    if (!choices.some(choice => choice.checked && !choice.disabled)) choices[0].checked = true;
    const help = !model.value ? 'pick' : allowed.length ? 'auto' : 'fixed';
    for (const note of fields.querySelectorAll('[data-effort-help]')) note.hidden = note.dataset.effortHelp !== help;
  });
}

const modelSettingsForm = document.querySelector('[data-model-settings-form]');
if (modelSettingsForm) {
  const values = () => new URLSearchParams(new FormData(modelSettingsForm)).toString();
  const initial = values();
  const dirty = modelSettingsForm.querySelector('[data-model-dirty]');
  const saved = modelSettingsForm.querySelector('[data-model-saved]');
  const wasSaved = !saved.hidden;
  modelSettingsForm.addEventListener('change', () => {
    const changed = values() !== initial;
    dirty.hidden = !changed;
    saved.hidden = !wasSaved || changed;
  });
}
