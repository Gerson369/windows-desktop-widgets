const iconPreference = 'desktop-widgets.site-icon'
const iconButtons = [...document.querySelectorAll('[data-site-icon]')]
const brandIcon = document.querySelector('#site-brand-icon')
const favicon = document.querySelector('#site-favicon')

function applySiteIcon(button) {
  const imageUrl = button.querySelector('img').src
  brandIcon.src = imageUrl
  favicon.href = button.dataset.favicon || imageUrl
  for (const option of iconButtons) option.setAttribute('aria-pressed', String(option === button))
}

try {
  const saved = localStorage.getItem(iconPreference)
  const selected = iconButtons.find(button => button.dataset.siteIcon === saved)
  if (selected) applySiteIcon(selected)
} catch { /* The default HTML icon also works when storage is unavailable. */ }

for (const button of iconButtons) {
  button.addEventListener('click', () => {
    applySiteIcon(button)
    try { localStorage.setItem(iconPreference, button.dataset.siteIcon) } catch { /* Keep the selection for this page. */ }
  })
}
