<script setup lang="ts">
import type { AppIconStyle } from '../../shared/app-icon'

defineProps<{ styleId?: AppIconStyle }>()
const organizerIcon = new URL('../../../resources/tray-icon.png', import.meta.url).href
const windowIcon = new URL('../../../resources/tray-icon-window.png', import.meta.url).href
</script>

<template>
  <img class="widget-app-icon" :src="styleId === 'window' ? windowIcon : organizerIcon" alt="" draggable="false" />
</template>

<style scoped>
.widget-app-icon {
  width: 20px;
  height: 20px;
  flex: none;
  object-fit: contain;
  pointer-events: none;
}
</style>
