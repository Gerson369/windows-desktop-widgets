<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { shutdownDelayLimit, type ShutdownTimerState } from '../../shared/shutdown-timer'
import { toolbox } from '../toolbox'
import AssistantIcon from './AssistantIcon.vue'

const props = defineProps<{ state: ShutdownTimerState }>()
const emit = defineEmits<{ close: [] }>()
const presets = [15, 30, 60, 120]
const minutes = ref<number | string>(30)
const now = ref(Date.now())
const heading = ref<HTMLElement>()
const error = ref('')
const busy = ref(false)
const clock = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const valid = computed(() => typeof minutes.value === 'number' && Number.isInteger(minutes.value) && minutes.value >= 1 && minutes.value <= shutdownDelayLimit)
const deadline = computed(() => props.state.status === 'scheduled'
  ? props.state.deadline
  : valid.value ? now.value + Number(minutes.value) * 60_000 : null)
const countdown = computed(() => {
  if (props.state.status !== 'scheduled') return ''
  const seconds = Math.max(0, Math.ceil((props.state.deadline - now.value) / 1000))
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':')
})

let ticker: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  heading.value?.focus()
  ticker = setInterval(() => { now.value = Date.now() }, 1000)
})
onBeforeUnmount(() => clearInterval(ticker))

async function submit() {
  if (busy.value || props.state.status === 'shutting-down') return
  busy.value = true
  error.value = ''
  try {
    if (props.state.status === 'scheduled') await toolbox.shutdownTimer.cancel()
    else if (valid.value) await toolbox.shutdownTimer.schedule(Number(minutes.value))
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section id="shutdown-panel" class="shutdown-panel" aria-labelledby="shutdown-heading">
    <div class="shutdown-heading">
      <h2 id="shutdown-heading" ref="heading" tabindex="-1">定时关机</h2>
      <button type="button" class="shutdown-close" aria-label="关闭定时关机面板" title="关闭面板" @click="emit('close')"><AssistantIcon name="close"/></button>
    </div>
    <p v-if="state.status === 'shutting-down'" role="status">正在请求 Windows 关机…</p>
    <form v-else @submit.prevent="submit">
      <template v-if="state.status === 'scheduled'">
        <p class="shutdown-countdown" role="timer" aria-label="关机剩余时间">{{ countdown }}</p>
      </template>
      <template v-else>
        <div class="shutdown-presets" aria-label="常用时长">
          <button v-for="preset in presets" :key="preset" type="button" :aria-pressed="minutes === preset" @click="minutes = preset">
            {{ preset >= 60 ? `${preset / 60} 小时` : `${preset} 分钟` }}
          </button>
        </div>
        <label class="shutdown-duration">
          <span>关机倒计时</span>
          <input v-model.number="minutes" type="number" min="1" :max="shutdownDelayLimit" step="1" required>
          <span>分钟</span>
        </label>
      </template>
      <p v-if="deadline !== null" class="shutdown-time">预计 {{ clock.format(deadline) }} 关机</p>
      <button type="submit" :class="{ 'shutdown-confirm': state.status === 'idle' }" :disabled="busy || (state.status === 'idle' && !valid)">
        {{ state.status === 'scheduled' ? '取消定时关机' : '确认定时关机' }}
      </button>
      <p v-if="error" class="shutdown-error" role="alert">{{ error }}</p>
    </form>
    <p class="shutdown-help">关机前请保存文件。电脑睡眠或退出桌面搭子会取消计时。</p>
  </section>
</template>

<style scoped>
.shutdown-panel { min-height: 0; margin: 8px 12px 12px; padding: 12px; overflow: auto; border: 1px solid var(--widget-outline); border-radius: 12px; }
.shutdown-heading, .shutdown-duration { display: flex; align-items: center; gap: 8px; }
.shutdown-heading { justify-content: space-between; margin-bottom: 12px; }
.shutdown-heading h2 { margin: 0; font-size: 1.14em; }
.shutdown-panel form { display: grid; gap: 10px; }
.shutdown-panel p { margin: 0; }
.shutdown-panel button, .shutdown-duration input { min-height: 32px; color: inherit; font: inherit; background: color-mix(in srgb, var(--widget-text) 6%, transparent); border: 1px solid var(--widget-outline); border-radius: var(--widget-control-radius); }
.shutdown-panel button { padding: 4px 8px; cursor: pointer; }
.shutdown-panel button:hover, .shutdown-panel button[aria-pressed="true"] { background: color-mix(in srgb, var(--widget-accent) 20%, transparent); }
.shutdown-panel button:disabled { opacity: .5; cursor: default; }
.shutdown-panel .shutdown-close { display: grid; place-items: center; width: 28px; min-height: 28px; padding: 3px; background: transparent; }
.shutdown-close svg { width: 16px; height: 16px; }
.shutdown-presets { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; font-size: .85em; }
.shutdown-presets button { padding-inline: 2px; }
.shutdown-duration input { min-width: 0; width: 5em; padding-inline: 8px; }
.shutdown-panel .shutdown-confirm { background: var(--widget-accent); color: #142822; font-weight: 600; }
.shutdown-panel .shutdown-confirm:hover:enabled { background: color-mix(in srgb, var(--widget-accent) 85%, white); }
.shutdown-countdown { font: 600 28px/1.2 'Segoe UI', sans-serif; font-variant-numeric: tabular-nums; color: var(--widget-accent); }
.shutdown-time, .shutdown-panel .shutdown-help { color: var(--widget-muted); font-size: .85em; }
.shutdown-panel .shutdown-help { margin-top: 12px; line-height: 1.5; }
.shutdown-error { color: #ffd0c6; }
</style>
