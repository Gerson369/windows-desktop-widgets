const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const finePointer = matchMedia('(hover: hover) and (pointer: fine)')

function enhanceNavigation(nav) {
  const links = [...nav.querySelectorAll('a')]
  const glow = document.createElement('span')
  glow.className = 'nav-glow'
  glow.setAttribute('aria-hidden', 'true')
  nav.prepend(glow)
  let hovered

  function positionGlow() {
    const current = links.find(link => link.hash && link.origin === location.origin &&
      link.pathname === location.pathname && link.hash === location.hash)
    for (const link of links) {
      if (link === current) link.setAttribute('aria-current', 'location')
      else link.removeAttribute('aria-current')
    }
    const target = nav.querySelector('a:focus-visible') || hovered || current
    if (target) {
      glow.style.width = `${target.offsetWidth}px`
      glow.style.height = `${target.offsetHeight}px`
      glow.style.transform = `translate(${target.offsetLeft}px, ${target.offsetTop}px)`
    }
    glow.classList.toggle('visible', Boolean(target))
  }

  nav.addEventListener('pointerover', event => {
    const link = event.target.closest('a')
    if (!finePointer.matches || event.pointerType === 'touch' || !link) return
    hovered = link
    positionGlow()
  })
  nav.addEventListener('pointerleave', () => {
    hovered = undefined
    positionGlow()
  })
  nav.addEventListener('focusin', positionGlow)
  nav.addEventListener('focusout', () => requestAnimationFrame(positionGlow))
  window.addEventListener('hashchange', positionGlow)
  window.addEventListener('resize', positionGlow)
  document.fonts?.ready.then(positionGlow)
  positionGlow()
}

function enhanceSpotlight(target) {
  let frame
  const reset = () => {
    cancelAnimationFrame(frame)
    target.classList.remove('is-lit')
  }
  target.addEventListener('pointermove', event => {
    if (!finePointer.matches || reducedMotion.matches || event.pointerType === 'touch') return
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      const bounds = target.getBoundingClientRect()
      target.style.setProperty('--pointer-x', `${event.clientX - bounds.left}px`)
      target.style.setProperty('--pointer-y', `${event.clientY - bounds.top}px`)
      target.classList.add('is-lit')
    })
  })
  target.addEventListener('pointerleave', reset)
  target.addEventListener('pointercancel', reset)
}

function revealCards() {
  if (reducedMotion.matches || !('IntersectionObserver' in window)) return
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      const card = entry.target
      if (!card.matches(':focus-within')) card.classList.add('appearing')
      observer.unobserve(card)
    }
  }, { threshold: 0.08 })
  document.querySelectorAll('.gallery .card').forEach(card => observer.observe(card))
}

function enhanceImagePreview(dialog) {
  if (!dialog?.showModal) return
  const title = dialog.querySelector('h2')
  const image = dialog.querySelector('img')
  let originLink
  let originImage
  let animation
  let closing = false

  function transition(opening) {
    if (reducedMotion.matches || !dialog.animate) return
    const from = originImage.getBoundingClientRect()
    const to = dialog.getBoundingClientRect()
    const origin = {
      transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`,
      opacity: 0.45
    }
    const expanded = { transform: 'none', opacity: 1 }
    return dialog.animate(opening ? [origin, expanded] : [expanded, origin], {
      duration: opening ? 300 : 220, easing: 'cubic-bezier(.2,.75,.25,1)'
    })
  }

  function closePreview() {
    if (closing) return
    const wasOpening = animation?.playState === 'running'
    animation?.cancel()
    animation = wasOpening ? undefined : transition(false)
    if (!animation) {
      dialog.close()
      return
    }
    closing = true
    animation.finished.then(() => dialog.close(), () => {})
  }

  dialog.querySelector('[data-preview-close]').addEventListener('click', closePreview)
  dialog.addEventListener('cancel', event => {
    event.preventDefault()
    closePreview()
  })
  dialog.addEventListener('click', event => {
    if (event.target === dialog) closePreview()
  })
  dialog.addEventListener('close', () => {
    closing = false
    animation = undefined
    originLink?.focus({ preventScroll: true })
  })

  for (const link of document.querySelectorAll('a[data-preview]')) {
    link.setAttribute('aria-haspopup', 'dialog')
    link.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const thumbnail = [...link.querySelectorAll('img')].find(candidate => candidate.src === link.href)
      if (!thumbnail) return
      event.preventDefault()
      originLink = link
      originImage = thumbnail
      title.textContent = link.querySelector('h3, .scene-label').textContent.replace(/^\d+/, '').trim()
      image.alt = originImage.alt.replace(/，点开看大图$/, '')
      image.width = Number(originImage.getAttribute('width'))
      image.height = Number(originImage.getAttribute('height'))
      image.src = link.href
      dialog.style.setProperty('--preview-width', `${Math.max(540, image.width + 26)}px`)
      dialog.showModal()
      animation = transition(true)
    })
  }
}

enhanceNavigation(document.querySelector('.masthead nav'))
document.querySelectorAll('.comparison .scene, .gallery .sample').forEach(enhanceSpotlight)
revealCards()
enhanceImagePreview(document.querySelector('.image-preview'))
