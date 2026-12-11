<script setup lang="ts">
import {computed,ref,onMounted,onBeforeUnmount} from 'vue'
import {toolbox} from '../toolbox'
import {useDesktopDrag} from '../useDesktopDrag'
import {useWidgetHover} from '../useWidgetHover'
import WellnessControls from './WellnessControls.vue'
import type {AppData} from '../../main/types'
const data=ref<AppData|null>(null),error=ref(''),drag=useDesktopDrag()
const dockedAbove = computed(() => data.value?.desktopModules.find(module => module.kind === 'health')?.dock?.edge === 'top')
const hover = useWidgetHover(() => Boolean(data.value?.settings.desktopHoverExpandEnabled), () => true, () => 180, () => drag.active, 80)
let dispose:(()=>void)|undefined
function startDrag(event:PointerEvent){
 if((event.target as Element).matches('.health-panel,.wellness-controls'))drag.start(event)
}
function revealForKeyboard(event: FocusEvent) {
  if (event.target instanceof Element && event.target.matches(':focus-visible')) void hover.open()
}
onMounted(async()=>{dispose=toolbox.data.onChanged(value=>data.value=value);try{data.value=await toolbox.data.get()}catch(reason){error.value=String(reason)}})
onBeforeUnmount(()=>dispose?.())
</script>
<template>
<main class="health-panel" :data-desktop-widget-ready="Boolean(data || error)" aria-label="健康提醒" title="拖动空白处移动，按住 Alt 可单独拖动健康提醒" :class="{ 'docked-above': dockedAbove }" :style="{'--health-alpha':(data?.settings.desktopModuleOpacity ?? 70)/100}" @mouseenter="hover.enter" @mouseleave="hover.leave" @focusin="revealForKeyboard" @focusout="hover.blur" @pointerdown="startDrag" @pointermove="drag.move" @pointerup="drag.finish" @pointercancel="drag.finish" @lostpointercapture="drag.finish">

 <p v-if="error" role="alert">{{error}}</p>
 <WellnessControls v-if="data" :data="data" :reveal-details="hover.open"/>
</main>
</template>
<style scoped>
.health-panel {
  position:relative; isolation:isolate; height:100vh; box-sizing:border-box;
  display:flex; flex-direction:column; border:1px solid transparent;
  border-radius:var(--widget-radius,14px); overflow:hidden;
  color:var(--widget-text,#f4f7f6); font:11px 'Microsoft YaHei UI',sans-serif;
  cursor:grab; touch-action:none;
}
.health-panel::before {
  content:''; position:absolute; inset:-1px; z-index:-1; pointer-events:none;
  background:var(--widget-surface); animation:health-surface-in 150ms ease-out both;
}
@keyframes health-surface-in { from { opacity:0; } to { opacity:1; } }
.health-panel :deep(.wellness-controls) { flex:1; min-height:0; }
.health-panel :deep(.health-control),.health-panel :deep([role=status]),.health-panel :deep([role=alert]) { cursor:default; }
.health-panel :deep(.health-error) { top:4px; bottom:auto; max-height:54px; overflow:auto; font-size:10px; padding:4px 6px; z-index:12; }
p { font-size:10px; margin:0 8px; color:#ffb0a5; }
@media (max-height:48px) {
  /* A single alpha step keeps the transparent drag and hover area hittable on Windows. */
  .health-panel { background:rgb(0 0 0 / .004); }
  .health-panel::before,.health-panel :deep(.health-flood) { display:none; }
  .health-panel :deep(.health-error) { clip-path:inset(50%); }
}
@media (prefers-reduced-motion:reduce) {
  .health-panel::before { animation:none; }
}
</style>
