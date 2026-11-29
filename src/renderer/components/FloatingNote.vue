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

async function update(patch: Partial<StickyNote>) {
  try { await toolbox.notes.update(props.noteId, patch); error.value = '' }
  catch { error.value = '无法更新便签设置。' }
}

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
      <span class="drag-handle" aria-hidden="true">⋮⋮</span>
      <div class="actions">
        <template v-if="note">
          <input :value="note.color" title="便签颜色" type="color" @change="update({color: ($event.target as HTMLInputElement).value})" />
          <button title="添加勾选项" @click="body?.checklist(false)">＋☐</button>
          <button title="完成第一项未勾选内容" @click="body?.checklist(true)">☑</button>
          <button :class="{ active: note.pinned }" :title="note.pinned ? '取消置顶' : '保持置顶'" @click="update({pinned: !note.pinned})">{{ note.pinned ? '置顶中' : '置顶' }}</button>
        </template>
        <button title="隐藏便签" @click="hide">×</button>
      </div>
    </header>
    <p v-if="error" role="alert">{{ error }}</p>
    <NoteBody v-if="note" ref="body" :note="note" floating autofocus />
    <footer><span>自动保存</span><span>拖动顶栏移动</span></footer>
  </main>
</template>
<style scoped>
.floating-note { display: flex; flex-direction: column; width: 100vw; height: 100vh; overflow: hidden; color: #392d19; background: var(--note-color); font-family: Inter, "Microsoft YaHei", sans-serif; box-shadow: inset 0 0 0 1px rgba(90,68,23,.18); }
.note-titlebar { display: flex; align-items: center; justify-content: space-between; gap: 7px; min-height: 42px; padding: 0 9px; border-bottom: 1px solid rgba(83,61,17,.17); background: rgba(255,255,255,.18); -webkit-app-region: drag; }
.drag-handle { color: rgba(55,41,20,.5); letter-spacing: -2px; cursor: grab; }
.actions { display: flex; align-items: center; gap: 5px; -webkit-app-region: no-drag; }.actions input { width: 23px; height: 23px; padding: 0; border: 0; background: transparent; cursor: pointer; }.actions button { border: 1px solid rgba(80,60,21,.18); border-radius: 6px; padding: 4px 7px; background: rgba(255,255,255,.28); color: #4b381a; font-size: 11px; cursor: pointer; }.actions button:hover, .actions button.active { background: rgba(255,255,255,.65); }
.floating-note footer { display: flex; justify-content: space-between; padding: 8px 12px; color: rgba(67,50,18,.65); font-size: 11px; border-top: 1px solid rgba(83,61,17,.14); }
</style>
