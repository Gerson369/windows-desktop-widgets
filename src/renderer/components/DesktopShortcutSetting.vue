<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'
import { toolbox } from '../toolbox'

const emit = defineEmits<{ saved: [message: string] }>()
const enabled = ref<boolean | null>(null)
const pending = ref(false)
const errorMessage = ref('')

async function syncShortcut(desired?: boolean) {
  if (pending.value) return
  pending.value = true
  errorMessage.value = ''
  try {
    if (desired === undefined) {
      enabled.value = await toolbox.desktopShortcut.get()
    } else {
      enabled.value = await toolbox.desktopShortcut.set(desired)
      emit('saved', enabled.value ? '已创建桌面快捷方式' : '已移除桌面快捷方式')
    }
  } catch (error) {
    if (desired === undefined) enabled.value = null
    const action = desired === undefined ? '读取' : '设置'
    errorMessage.value = `${action}桌面快捷方式失败，${error instanceof Error ? error.message : '请重试。'}`
  } finally {
    pending.value = false
  }
}

function refreshShortcut() { void syncShortcut() }

onMounted(() => {
  refreshShortcut()
  window.addEventListener('focus', refreshShortcut)
})
onBeforeUnmount(() => window.removeEventListener('focus', refreshShortcut))
</script>

<template>
  <div class="settings-row" :aria-busy="pending">
    <div>
      <span>桌面快捷方式</span>
      <p v-if="errorMessage" class="settings-hint settings-error" role="alert">{{ errorMessage }}</p>
    </div>
    <button v-if="enabled !== null" type="button" class="settings-switch" role="switch" aria-label="桌面快捷方式" :aria-checked="enabled" :disabled="pending" @click="syncShortcut(!enabled)"/>
    <small v-else-if="pending" class="settings-hint" role="status">读取中…</small>
    <button v-else type="button" class="settings-link" aria-label="重新读取桌面快捷方式" @click="refreshShortcut">重试</button>
  </div>
</template>
