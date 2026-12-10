<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { StickyNote } from '../../main/types'
import { toolbox } from '../toolbox'
import NoteBody from './NoteBody.vue'

const props = defineProps<{ noteId: string }>()
const note = ref<StickyNote | null>(null)
const body = ref<InstanceType<typeof NoteBody>>()
const error = ref('')
let dispose: (() => void) | undefined

async function hide() {
  if (body.value && !await body.value.flush()) return
  try { await toolbox.notes.hide(props.noteId) }
  catch { error.value = '无法关闭便签。' }
}

onMounted(async () => {
  dispose = toolbox.notes.onChanged(changed => {
    if (changed.id === props.noteId) note.value = changed
  })
  try {
    const current = await toolbox.notes.get(props.noteId)
    if (!note.value) note.value = current
    if (!note.value) error.value = '该便签已被删除。'
  } catch { error.value = '无法加载便签。' }
})
onBeforeUnmount(() => dispose?.())
</script>
<template>
  <main class="floating-note" :style="{ '--note-color': note?.color || '#fff0a8' }">
    <header class="note-titlebar">
      <button type="button" class="note-close" aria-label="关闭便签窗口" title="关闭便签窗口" @click="hide">×</button>
    </header>
    <p v-if="error" class="note-error" role="alert">{{ error }}</p>
    <NoteBody v-if="note" ref="body" :note="note" floating autofocus />
  </main>
</template>
<style scoped>
.floating-note {
  display: flex;
  flex-direction: column;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  color: #392d19;
  background: linear-gradient(180deg, #fff3, transparent 48px), var(--note-color);
  font-family: Inter, "Microsoft YaHei", sans-serif;
  box-shadow: inset 0 0 0 1px #5a441724;
}
.note-titlebar { display: flex; justify-content: flex-end; padding: 4px 6px 0; min-height: 30px; -webkit-app-region: drag; }
.note-close { width: 26px; height: 26px; padding: 0; border: 0; border-radius: 5px; background: transparent; color: #5a461f; font-size: 18px; cursor: pointer; -webkit-app-region: no-drag; }
.note-close:hover { background: #654a2020; }
.note-error { margin: 0 16px 8px; font-size: 12px; }
</style>
