<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { StickyNote } from '../../main/types'
import { noteContentLimit } from '../../shared/note-content'
import { createSaveQueue } from '../save-queue'
import { toolbox } from '../toolbox'

const props = defineProps<{ note: StickyNote; floating?: boolean; autofocus?: boolean }>()
const editor = ref<HTMLTextAreaElement>()
const draft = ref(props.note.content)
const error = ref('')
const enqueue = createSaveQueue()
let dirty = false
let timer: ReturnType<typeof setTimeout> | undefined

watch(() => props.note.content, content => { if (!dirty) draft.value = content })

function flush(): Promise<boolean> {
  clearTimeout(timer)
  return enqueue(async () => {
    if (!dirty) return true
    const content = draft.value
    try {
      await toolbox.notes.update(props.note.id, { content })
      if (draft.value === content) dirty = false
      error.value = ''
      return true
    } catch {
      error.value = '便签未保存。'
      return false
    }
  })
}

function edit(content: string) {
  draft.value = content
  dirty = true
  clearTimeout(timer)
  timer = setTimeout(flush, 400)
}

onMounted(() => {
  if (props.autofocus) editor.value?.focus()
})
onBeforeUnmount(() => { void flush() })
defineExpose({ flush })
</script>

<template>
  <textarea ref="editor" class="note-body" :class="{ 'inline-body': !floating, 'floating-body': floating }"
    rows="1" :value="draft" :maxlength="Math.max(noteContentLimit, note.content.length)"
    aria-label="便签内容" placeholder="写在这里…"
    @input="edit(($event.target as HTMLTextAreaElement).value)" @blur="flush" />
  <p v-if="error" role="alert">{{ error }} <button type="button" @click="flush">重试</button></p>
  <slot :flush="flush" />
</template>

<style scoped>
.note-body.inline-body {
  display: block;
  width: 100%;
  field-sizing: content;
  min-height: 0;
  resize: none;
  margin: 0 0 8px;
  line-height: 1.6;
}
.note-body.floating-body {
  flex: 1;
  min-height: 0;
  resize: none;
  border: 0;
  outline: 0;
  padding: 3px 16px 16px;
  background: transparent;
  color: #3c2e15;
  font: 14px/1.6 Inter, "Microsoft YaHei", sans-serif;
}
</style>
