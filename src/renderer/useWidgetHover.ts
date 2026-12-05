import { onBeforeUnmount, ref, watch } from 'vue'

export const compactWidgetHoverDelay = 100

export function useWidgetHover(enabled: () => boolean, collapsed: () => boolean, delay: () => number, dragging: () => boolean, openDelay = 240) {
  const expanded = ref(false)
  let timer = 0
  let pointerInside = false
  let dismissed = false
  const clear = () => { if (timer) window.clearTimeout(timer); timer = 0 }
  const cancel = () => {
    clear()
    if (!expanded.value) return
    expanded.value = false
    void window.toolbox.desktopModules.hover(false).catch(console.error)
  }
  const open = async () => {
    clear()
    if (dismissed || !enabled() || !collapsed() || dragging() || expanded.value) return
    expanded.value = true
    try { await window.toolbox.desktopModules.hover(true) }
    catch (error) { expanded.value = false; console.error(error) }
  }
  const enter = () => {
    pointerInside = true
    clear()
    if (dismissed || !enabled() || !collapsed() || expanded.value) return
    timer = window.setTimeout(open, openDelay)
  }
  const leave = () => {
    pointerInside = false
    dismissed = false
    clear()
    if (!expanded.value) return
    timer = window.setTimeout(() => {
      if (dragging() || document.activeElement?.matches('input,textarea,select') || document.querySelector('.file-context-menu,.health-popover:not(dialog),dialog.health-popover[open],.todo-reminder-editor')) { leave(); return }
      cancel()
    }, delay())
  }
  const dismiss = () => {
    dismissed = pointerInside
    cancel()
  }
  const keepOpen = () => {
    if (!enabled() || !pointerInside) return false
    expanded.value = true
    return true
  }
  const blur = () => { if (!pointerInside && expanded.value) leave() }
  watch([enabled, collapsed], () => { if (!enabled() || !collapsed()) cancel() })
  onBeforeUnmount(cancel)
  return { expanded, enter, leave, open, blur, cancel, dismiss, keepOpen }
}
