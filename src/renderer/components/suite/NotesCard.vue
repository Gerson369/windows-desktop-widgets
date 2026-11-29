<script setup lang="ts">
import { ref } from 'vue'
import type { AppData, StickyNote } from '../../../main/types'
import { toolbox } from '../../toolbox'
import AssistantIcon from '../AssistantIcon.vue'
import NoteBody from '../NoteBody.vue'

defineProps<{ data: AppData }>()
const focusId = ref('')
const error = ref('')

async function perform(action: () => Promise<unknown>) {
  try { await action(); error.value = '' }
  catch (reason) { error.value = String(reason) }
}

async function add() {
  const id = crypto.randomUUID()
  focusId.value = id
  await toolbox.entity.upsert('notes', { id, content: '', color: '#fff0a8', pinned: false, updatedAt: new Date().toISOString() })
}

async function remove(note: StickyNote) {
  const preview = note.content.trim().split('\n')[0].slice(0, 30)
  if (confirm(preview ? `删除便签“${preview}”？` : '删除这条空便签？')) await toolbox.entity.remove('notes', note.id)
}
</script>
<template>
  <button type="button" class="note-add" @click="perform(add)"><AssistantIcon name="plus"/>新建</button>
  <div v-for="note in data.notes" :key="note.id" class="entry note-entry">
    <NoteBody :note="note" :autofocus="focusId === note.id" @focused="focusId = ''" />
    <div class="row">
      <button @click="perform(() => toolbox.notes.show(note.id))">独立窗口</button>
      <button @click="perform(() => remove(note))">删除</button>
      <small>自动保存到本机</small>
    </div>
  </div>
  <p v-if="!data.notes.length" class="empty-state">记下一个念头，从新建便签开始。</p>
  <p v-if="error" role="alert">{{ error }}</p>
</template>

<style scoped>
.note-add { display: flex; align-items: center; gap: 4px; white-space: nowrap; }
.note-add svg { width: 15px; height: 15px; }
.note-entry .row { gap: 6px; }
.note-entry .row button { padding: 3px 8px; min-height: 28px; font-size: 11px; }
.note-entry .row small { margin-left: auto; font-size: 10px; }
</style>
