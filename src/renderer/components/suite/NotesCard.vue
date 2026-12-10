<script setup lang="ts">
import { nextTick, ref } from 'vue'
import type { AppData, StickyNote } from '../../../main/types'
import { noteContentLimit } from '../../../shared/note-content'
import { toolbox } from '../../toolbox'
import NoteBody from '../NoteBody.vue'

defineProps<{ data: AppData }>()
const draft = ref('')
const composer = ref<HTMLTextAreaElement>()
const saving = ref(false)
const error = ref('')

async function perform(action: () => Promise<unknown>) {
  try { await action(); error.value = '' }
  catch (reason) { error.value = String(reason) }
}

async function add() {
  const content = draft.value
  if (saving.value || !content.trim()) return
  saving.value = true
  try {
    await perform(async () => {
      await toolbox.entity.upsert('notes', { id: crypto.randomUUID(), content, color: '#fff0a8', pinned: false, updatedAt: new Date().toISOString() })
      draft.value = ''
    })
  } finally {
    saving.value = false
    await nextTick()
    composer.value?.focus()
  }
}

async function openWindow(note: StickyNote, flush: () => Promise<boolean>) {
  if (await flush()) await perform(() => toolbox.notes.show(note.id))
}

async function remove(note: StickyNote) {
  const preview = note.content.trim().split('\n')[0].slice(0, 30)
  if (confirm(preview ? `删除便签“${preview}”？` : '删除这条空便签？')) await toolbox.entity.remove('notes', note.id)
}
</script>
<template>
  <form class="note-composer" @submit.prevent="add">
    <textarea ref="composer" v-model="draft" rows="1" aria-label="新便签内容" placeholder="写下一张便签…" :disabled="saving" :maxlength="noteContentLimit" />
    <button type="submit" :disabled="saving || !draft.trim()">添加</button>
  </form>
  <div v-for="note in data.notes" :key="note.id" class="entry note-entry">
    <NoteBody :note="note" v-slot="{ flush }">
      <div class="row note-actions">
        <button type="button" @click="openWindow(note, flush)">独立窗口</button>
        <button v-if="note.pinned" type="button" @click="perform(() => toolbox.notes.update(note.id, { pinned: false }))">取消置顶</button>
        <button type="button" @click="perform(() => remove(note))">删除</button>
      </div>
    </NoteBody>
  </div>
  <p v-if="error" role="alert">{{ error }}</p>
</template>

<style scoped>
.suite-content .note-composer { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px; align-items: end; margin: 0 0 8px; }
.note-composer textarea { field-sizing: content; min-height: 0; resize: none; line-height: 1.6; }
.note-composer button { white-space: nowrap; }
.note-entry .note-actions { gap: 8px; }
.note-entry .note-actions button { padding: 3px 6px; min-height: 26px; font-size: 11px; border-color: transparent; background: transparent; }
.note-entry .note-actions button:hover { background: #ffffff12; }
</style>
