<script setup lang="ts">
import { toolbox } from '../toolbox'

import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { AppData } from '../../main/types'
import type { ShutdownTimerState } from '../../shared/shutdown-timer'
import { assistantTools, assistantDetailTools, type AssistantToolId } from '../../main/desktop-panels'
import { useDesktopDrag } from '../useDesktopDrag'
import { compactWidgetHoverDelay, useWidgetHover } from '../useWidgetHover'
import AssistantIcon from './AssistantIcon.vue'
import DesktopModule from './DesktopModule.vue'
import SuiteWidget from './SuiteWidget.vue'
import SettingsPanel from './SettingsPanel.vue'
import AssistantOverview from './AssistantOverview.vue'
import ShutdownPanel from './ShutdownPanel.vue'

const props=defineProps<{initialSettings?:boolean}>()
const settingsOpen=ref(Boolean(props.initialSettings))
const settingsVisited=ref(Boolean(props.initialSettings))
const settingsSection=ref('health')
const shutdownOpen = ref(false)
const shutdownState = ref<ShutdownTimerState>({ status: 'idle' })
const shutdownTrigger = ref<HTMLButtonElement>()
const shutdownNow = ref(Date.now())
function openSettings(section=settingsSection.value){shutdownOpen.value=false;settingsVisited.value=true;settingsSection.value=section;settingsOpen.value=true;void update({collapsed:false})}
const api = toolbox
const data = ref<AppData | null>(null)
const active = ref<AssistantToolId>('todos')
const error = ref('')
const reminderId = ref('')
const drag = useDesktopDrag(true)
const pinning = ref(false)
const module = computed(() => data.value?.desktopModules.find(item => item.kind === 'todos'))
const hover = useWidgetHover(() => Boolean(data.value?.settings.desktopHoverExpandEnabled) && !settingsOpen.value, () => Boolean(module.value?.collapsed), () => compactWidgetHoverDelay, () => drag.active || pinning.value || shutdownOpen.value, compactWidgetHoverDelay)
const collapsed = computed(() => Boolean(module.value?.collapsed) && !hover.expanded.value)
const shutdownClockVisible = computed(() => !collapsed.value && !settingsOpen.value && (shutdownOpen.value || shutdownState.value.status === 'scheduled'))
const shutdownCountdown = computed(() => {
  if (shutdownState.value.status !== 'scheduled') return ''
  const seconds = Math.max(0, Math.ceil((shutdownState.value.deadline - shutdownNow.value) / 1000))
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':')
})
watch([shutdownClockVisible, shutdownState], ([visible], _, onCleanup) => {
  if (!visible) return
  const tick = () => { shutdownNow.value = Date.now() }
  tick()
  const timer = setInterval(tick, 1000)
  onCleanup(() => clearInterval(timer))
})
const pinned = computed(() => module.value?.collapsed === false)
const title = computed(() => [...assistantTools,...assistantDetailTools].find(tool => tool.id === active.value)!.title)
let dispose: (() => void) | undefined
let disposeNavigation: (() => void) | undefined
let disposeShutdown: (() => void) | undefined
function dismissShutdown() {
  shutdownOpen.value = false
  hover.blur()
}
function closeShutdown() {
  dismissShutdown()
  shutdownTrigger.value?.focus()
}
function handleShutdownOutsideClick(event: MouseEvent) {
  if (event.target instanceof Element && event.target.closest('#shutdown-panel, .shutdown-trigger')) return
  dismissShutdown()
}
watch(shutdownOpen, (open, _, onCleanup) => {
  if (!open) return
  document.addEventListener('click', handleShutdownOutsideClick, true)
  window.addEventListener('blur', dismissShutdown)
  onCleanup(() => {
    document.removeEventListener('click', handleShutdownOutsideClick, true)
    window.removeEventListener('blur', dismissShutdown)
  })
})
async function update(patch: { visible?: boolean; collapsed?: boolean; keepHoverOpen?: boolean }) {
  try { await api.desktopModules.update('todos', patch) } catch (reason) { error.value = String(reason) }
}
async function toggleCollapsed() {
  hover.dismiss()
  settingsOpen.value = false
  shutdownOpen.value = false
  await update({ collapsed: true })
}
async function togglePinned(event: MouseEvent) {
  if (drag.consumeClick(event) || pinning.value) return
  pinning.value = true
  try {
    if (pinned.value) {
      if (hover.keepOpen()) await update({ collapsed: true, keepHoverOpen: true })
      else await toggleCollapsed()
    } else await update({ collapsed: false })
  } finally {
    pinning.value = false
  }
}
function keydown(event: KeyboardEvent) {
  if(event.defaultPrevented)return
  if (event.key === 'Escape' && shutdownOpen.value) { event.preventDefault(); closeShutdown(); return }
  if(event.key==='Escape' && settingsOpen.value){event.preventDefault();settingsOpen.value=false;return}
  if (event.key === 'Escape' && !(event.target instanceof Element && event.target.closest('input,textarea,select,dialog,[popover],[role=dialog],.health-popover'))) void api.suite.visibility('closeOverlay')
}
function selectTool(id: typeof active.value) { reminderId.value = ''; active.value = id }
function navigate(event: KeyboardEvent, index: number) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? assistantTools.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + assistantTools.length) % assistantTools.length
  selectTool(assistantTools[next].id)
  document.querySelector<HTMLButtonElement>(`[data-tool="${active.value}"]`)?.focus()
}
onMounted(async () => {
  document.addEventListener('keydown', keydown)
  disposeNavigation = api.events.onNavigate(section => {
    shutdownOpen.value = section === 'shutdown' && api.shutdownTimer.available
    if (shutdownOpen.value) { settingsOpen.value = false; return }
    if(section==='settings' || section==='reminders' || section.startsWith('settings:')){openSettings(section==='settings:appearance'?'appearance':section==='settings:desktop'?'desktop':'health');return}
    settingsOpen.value=false
    const tool=[...assistantTools,...assistantDetailTools].find(tool=>tool.id===section)
    if(tool){selectTool(tool.id);void update({collapsed:false});return}
    if (section === 'wellness:hydration' || section === 'wellness:sedentary') { void update({ collapsed: false }); return }
    if (!section.startsWith('todo-reminder:')) return
    reminderId.value = section.slice('todo-reminder:'.length)
    active.value = 'todos'
  })
  if (api.shutdownTimer.available) {
    disposeShutdown = api.shutdownTimer.onChanged(state => { shutdownState.value = state })
    void api.shutdownTimer.get().then(state => { shutdownState.value = state }).catch(console.error)
  }
  try {
    dispose = api.data.onChanged(next => { data.value = next })
    data.value = await api.data.get()
  } catch (reason) { error.value = String(reason) }
})
onBeforeUnmount(() => { dispose?.(); disposeNavigation?.(); disposeShutdown?.(); document.removeEventListener('keydown', keydown) })
</script>
<template>
  <main class="assistant-panel" :data-desktop-widget-ready="Boolean(data || error)" :class="{ 'widget-compact': collapsed }" :style="{ '--panel-alpha': (data?.settings.desktopModuleOpacity ?? 70) / 100 }" @mouseenter="hover.enter" @mouseleave="hover.leave">
    <header class="module-header assistant-header" @pointerdown="drag.start" @pointermove="drag.move" @pointerup="drag.finish" @pointercancel="drag.finish" @lostpointercapture="drag.finish">
      <button type="button" class="widget-trigger" :class="{ 'compact-widget-button': collapsed }" :aria-label="pinned ? '解锁桌面搭子' : '锁定桌面搭子'" :title="`${pinned ? '点击解锁' : '点击锁定展开'} · 按住 Alt 拖动可单独移动`" :aria-pressed="pinned" :aria-expanded="!collapsed" :disabled="!module || pinning" @click="togglePinned">
        <AssistantIcon name="todo"/>
      </button>
      <template v-if="!collapsed">
        <b>{{ settingsOpen ? '助手设置' : '桌面搭子' }}</b>
        <button
          v-if="api.shutdownTimer.available && !settingsOpen"
          ref="shutdownTrigger"
          type="button"
          class="shutdown-trigger"
          :class="{ 'shutdown-scheduled': shutdownState.status !== 'idle' }"
          :aria-label="shutdownCountdown ? '定时关机已开启' : '定时关机'"
          :title="shutdownCountdown ? '定时关机已开启' : '定时关机'"
          :aria-description="shutdownCountdown ? `关机剩余 ${shutdownCountdown}` : undefined"
          :aria-expanded="shutdownOpen"
          :aria-controls="shutdownOpen ? 'shutdown-panel' : undefined"
          @click="shutdownOpen ? closeShutdown() : shutdownOpen = true"
        >
          <span v-if="shutdownCountdown" class="shutdown-trigger-countdown" aria-hidden="true">{{ shutdownCountdown }}</span>
          <AssistantIcon name="power"/>
        </button>
        <button :title="settingsOpen ? '返回助手' : '设置'" :aria-label="settingsOpen ? '返回助手' : '设置'" @click="settingsOpen ? settingsOpen=false : openSettings()"><AssistantIcon :name="settingsOpen ? 'back' : 'menu'"/></button>
      </template>
    </header>
    <SettingsPanel v-if="settingsVisited" v-show="settingsOpen && !collapsed" :section="settingsSection" @section="settingsSection=$event"/>
      <ShutdownPanel v-if="shutdownOpen && !settingsOpen && !collapsed" :state="shutdownState" :now="shutdownNow" :countdown="shutdownCountdown" @close="closeShutdown"/>
      <AssistantOverview v-if="data" v-show="!shutdownOpen && !settingsOpen && !collapsed" :data="data" :active="active" @select="selectTool($event)"/>
      <nav v-show="!shutdownOpen && !settingsOpen && !collapsed" class="assistant-tools" role="tablist" aria-label="助手功能">
        <button v-for="(tool, index) in assistantTools" :id="`tool-${tool.id}`" :key="tool.id" :data-tool="tool.id" role="tab" :aria-selected="active === tool.id" :aria-label="tool.title" :aria-controls="`content-${active}`" :tabindex="active === tool.id ? 0 : -1" :title="tool.title" @click="selectTool(tool.id)" @keydown="navigate($event, index)"><AssistantIcon :name="tool.icon"/><span>{{ tool.title }}</span></button>
      </nav>
      <section v-if="data" v-show="!shutdownOpen && !settingsOpen && !collapsed" :id="`content-${active}`" class="assistant-content" role="tabpanel" :aria-label="title">
        <DesktopModule v-show="active === 'todos'" module-id="todos" :reminder-id="reminderId" embedded/>
        <SuiteWidget v-if="active !== 'todos'" :key="active" :module-id="active" embedded/>
      </section>
      <p v-else v-show="!shutdownOpen && !settingsOpen && !collapsed" class="panel-message">正在加载…</p>
    <p v-if="error && !collapsed" role="alert" class="panel-message">{{ error }}</p>
  </main>
</template>
<style scoped>
.assistant-panel>:not(.assistant-flood){position:relative;z-index:1}.assistant-flood{position:absolute;inset:40px 0 0;z-index:0;pointer-events:none;transform:translateY(calc((1 - var(--water-level))*100%));transition:transform 1s linear;overflow:visible}.flood-surface{position:absolute;left:0;top:-12px;width:200%;height:calc(100% + 12px);fill:color-mix(in srgb,var(--overflow-color) 24%,transparent);animation:flood-swell 4s linear infinite}@keyframes flood-swell{from{transform:translateX(0)}to{transform:translateX(-50%)}}@media(prefers-reduced-motion:reduce){.assistant-flood{transition:none}.flood-surface{animation:none}}

.assistant-panel{position:relative;isolation:isolate;height:100%;display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--widget-outline);border-radius:var(--widget-radius,14px);background:var(--widget-surface);color:var(--widget-text,#f4f7f6);font:var(--widget-font-size,14px) 'Microsoft YaHei UI',sans-serif}
.assistant-panel>header button,.assistant-tools button{font:inherit;color:inherit;cursor:pointer;background:transparent;border:0;border-radius:var(--widget-control-radius,8px)}.assistant-panel>header button:hover,.assistant-tools button:hover{background:#ffffff16}.assistant-panel button:focus-visible{outline:2px solid #a4dbb6;outline-offset:-2px}.assistant-header svg,.assistant-tools svg{width:18px;height:18px;flex-shrink:0}
.assistant-header{display:flex;align-items:center;gap:8px;flex:0 0 36px;padding:0 12px;cursor:move;touch-action:none;user-select:none}.assistant-header>b{margin-right:auto;font-size:13px;font-weight:600;letter-spacing:.02em}.assistant-header>svg{color:#b8ddc7}.assistant-header button{display:grid;place-items:center;flex:none;width:28px;height:28px;padding:0;border-radius:8px}
.assistant-header .shutdown-trigger[aria-expanded=true] { background: #ffffff16; }
.assistant-header .shutdown-scheduled { color: #f2c894; }
.assistant-header .shutdown-trigger:has(.shutdown-trigger-countdown) { display:flex; align-items:center; gap:5px; width:auto; padding-inline:6px 5px; }
.shutdown-trigger-countdown { font:600 11px/1 'Segoe UI',sans-serif; font-variant-numeric:tabular-nums; white-space:nowrap; }
.assistant-tools{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));margin:2px 12px 8px;padding:3px;border:1px solid var(--widget-line,#d9e8e32b);border-radius:12px;flex:0 0 44px;gap:3px;background:color-mix(in srgb,#10251c18 calc(var(--widget-decoration)*100%),transparent)}.assistant-tools button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;border-radius:8px;min-width:0;color:#c4d1ca}.assistant-tools button span{font-size:10px;line-height:12px;white-space:nowrap}.assistant-tools button[aria-selected=true]{background:#a4dbb625;color:#daf4e4;box-shadow:inset 0 0 0 1px color-mix(in srgb,#b8e1ca38 calc(var(--widget-decoration)*100%),transparent)}.assistant-tools button[aria-selected=true] svg{color:#b8e1ca}
.assistant-content{flex:1;min-height:0;overflow:hidden}.assistant-content :deep(.suite-widget){background:transparent;border:0;border-radius:0}.assistant-content :deep(.desktop-module){height:100%}.panel-message{padding:10px 14px;font-size:12px;line-height:1.6}.panel-message[role=alert]{color:#ffd0c6}
@media(max-height:360px){.assistant-tools{flex-basis:40px}}
</style>
