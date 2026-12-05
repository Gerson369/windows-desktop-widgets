<script setup lang="ts">
import { toolbox } from '../toolbox'

import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { hydrationCupMl, hydrationReminderVisual, reminderVisual, type ReminderKind, type WellnessSnapshot } from '../../main/wellness-reminders'
import type { AppData } from '../../main/types'
import HealthPhysics from './HealthPhysics.vue'
import HealthUndoButton from './HealthUndoButton.vue'
import AssistantIcon from './AssistantIcon.vue'
import { healthEffects, spineSegments, waterOverflowEffects } from '../health-effects'
import { hydrationPlanCanRecord, type HydrationRecording } from '../../main/hydration-plan'

const cupSvg = ref<SVGSVGElement | null>(null), spineSvg = ref<SVGSVGElement | null>(null), physicsActive = ref(false), fallingBones = ref<number[]>([])
const props = defineProps<{ data: AppData; revealDetails?: () => Promise<void> }>()
const api = toolbox
const snapshot = ref<WellnessSnapshot>({ state: {}, paused: false, now: Date.now() })
const now = ref(Date.now())
const plan = computed(() => snapshot.value.hydrationPlan)
const remainingMl = computed(() => plan.value ? Math.max(0, plan.value.goalMl - plan.value.consumedMl) : 0)
const bottleSurfaceY = computed(() => 51.5 - 35.8 * remainingMl.value / (plan.value?.goalMl || 1))
const canRecordWater = computed(() => !plan.value || hydrationPlanCanRecord(plan.value, snapshot.value.state.hydration, snapshot.value.paused ? snapshot.value.now : now.value))
const goalEditor = ref<HTMLDialogElement | null>(null)
const goalInput = ref<HTMLInputElement | null>(null)
const goalTrigger = ref<HTMLButtonElement | null>(null)
const goalMl = ref(String(props.data.settings.hydrationPlan.goalMl))
const goalError = ref('')
const goalValue = computed(() => /^\d+$/.test(goalMl.value.trim()) ? Number(goalMl.value) : NaN)
const validGoal = computed(() => Number.isInteger(goalValue.value) && goalValue.value >= 500 && goalValue.value <= 5000)
const error = ref('')
const feedback = ref('')
const menuFeedback=ref(''),menuFailed=ref(false),menuFeedbackUntil=ref(0)
const pending = ref(false)
const undoFailed = ref<ReminderKind | null>(null)
const lastDone = ref<ReminderKind | null>(null)
const feedbackUntil = ref(0)
const recentlyDone = (kind: ReminderKind) => lastDone.value === kind && now.value < feedbackUntil.value
let timer: number | undefined
let disposeNavigation: (() => void) | undefined
let disposeState: (() => void) | undefined
let disposeFeedback: (() => void) | undefined
const enabled = (kind: ReminderKind) => kind === 'hydration' ? props.data.settings.hydrationReminderEnabled || props.data.settings.hydrationPlan.enabled : props.data.settings.sedentaryReminderEnabled
const visualTime = computed(() => snapshot.value.paused ? snapshot.value.now : now.value)
const water = computed(() => hydrationReminderVisual(snapshot.value, visualTime.value))
const spine = computed(() => reminderVisual(snapshot.value.state.sedentary, visualTime.value))
const visual = (kind: ReminderKind) => kind === 'hydration' ? water.value : spine.value
const cupCapacity = computed(() => plan.value?.cupMl ?? props.data.settings.hydrationPlan.cupMl)
const currentCupMl = computed(() => hydrationCupMl(plan.value?.nextCupMl ?? 0, water.value.progress))
const cupHasRecordableWater = computed(() => currentCupMl.value > 0 && canRecordWater.value)
const cupActionLabel = computed(() => {
  if (cupHasRecordableWater.value) return `点击记录杯中的 ${currentCupMl.value} ml`
  return currentCupMl.value === 0 ? '杯中暂无水' : '今日饮水记录已达上限'
})
const cupFill = computed(() => cupCapacity.value > 0 ? currentCupMl.value / cupCapacity.value : 0)
const cupWaveScale = computed(() => Math.min(1, 8 * Math.min(cupFill.value, 1 - cupFill.value)))
const cupIsFull = computed(() => cupFill.value === 1)
const cupOverflowing = computed(() => cupIsFull.value && water.value.cupPercent > 100)
const waterEffects = computed(() => waterOverflowEffects(water.value.cupPercent, cupOverflowing.value))
const spineEffects = computed(() => healthEffects(spine.value.percent, spine.value.overdue))
const vertebrae = computed(() => spineSegments(spine.value.progress, spineEffects.value.separation, spineEffects.value.looseness))
const recoveryId = ref<string>()
watch(snapshot, (next, previous) => {
  const completed = next.undo?.sedentary?.id
  if (!completed) recoveryId.value = undefined
  else if (previous.state.sedentary && completed !== previous.undo?.sedentary?.id) recoveryId.value = completed
}, { flush: 'sync' })
const undo = (kind: ReminderKind) => {
  const record = snapshot.value.undo?.[kind]
  return record && record.expiresAt > now.value ? record : undefined
}
const undoProgress = (kind: ReminderKind) => {
  const record = undo(kind)
  return record ? Math.max(0, Math.min(1, (record.expiresAt - now.value) / 15000)) : 0
}
const canUndo = (kind: ReminderKind): boolean => Boolean(undo(kind))
const undoLabel = computed(() => {
  if (undoFailed.value) return undo(undoFailed.value) ? '撤销未完成，可重试' : '此操作已无法撤销'
  return '已撤销'
})
async function undoCompletion(kind: ReminderKind) {
  const record = undo(kind)
  if (!record || pending.value) return
  pending.value = true
  undoFailed.value = null
  error.value = ''; feedback.value = ''
  try { snapshot.value = await api.wellness.undo(record.id); if (lastDone.value === kind) lastDone.value = null; feedback.value = '已撤销，恢复原来的记录与计时' }
  catch { undoFailed.value = kind }
  finally { pending.value = false; now.value = Date.now() }
}
const label = (kind: ReminderKind): string => {
  if (kind === 'hydration' && plan.value?.status === 'complete') return '今日饮水目标已完成'
  if (kind === 'hydration' && plan.value?.enabled) {
    if (plan.value.status === 'before') return `今日喝水计划 ${plan.value.start} 开始`
    if (plan.value.status === 'ended') return '今日计划提醒已结束'
    if (!snapshot.value.state.hydration) return '今天没有后续喝水计时'
  }
  if (!enabled(kind)) return kind === 'hydration' ? '喝水通知已关闭' : '尚未开启，点击开始计时'
  if (snapshot.value.paused) return '计时已暂停，解锁或唤醒后继续'
  const state = visual(kind)
  if (state.snoozed) return `${state.minutes} 分钟后再提醒`
  if (state.overdue) return kind === 'hydration' ? (cupIsFull.value ? '水杯满了，该喝水了' : '到喝水时间了') : '坐得有点久，起来活动一下'
  return `${state.minutes || (kind === 'hydration' ? props.data.settings.hydrationIntervalMinutes : props.data.settings.sedentaryIntervalMinutes)} 分钟后提醒`
}
async function context(kind: ReminderKind) {
  try { await api.wellness.menu(kind) } catch(reason) { error.value=String(reason) }
}
async function action(kind: ReminderKind, mode: 'done' | 'snooze' | 'enable', recording?: HydrationRecording) {
  if (pending.value) return false
  pending.value = true
  undoFailed.value = null
  error.value = ''
  feedback.value = '';menuFeedback.value=''
  try {
    if (mode === 'enable') await api.settings.update(kind === 'hydration' ? { hydrationReminderEnabled: true } : { sedentaryReminderEnabled: true })
    else snapshot.value = await api.wellness.respond(kind, mode, recording)
    if (mode === 'done') { lastDone.value = kind; feedbackUntil.value = Date.now() + 700; now.value = Date.now() }
    feedback.value = mode === 'done' ? `${kind === 'hydration' ? `已记录 ${recording?.amountMl}ml` : '已活动'}，已更新提醒` : mode === 'snooze' ? '已推迟十分钟' : '已开启提醒'
    return true
  } catch (failure) { error.value = failure instanceof Error ? failure.message : '操作未完成'; return false }
  finally { pending.value = false }
}
async function complete(kind: ReminderKind) {
  if (kind === 'hydration') {
    if (pending.value || !cupHasRecordableWater.value) return
    await action('hydration', 'done', { amountMl: currentCupMl.value, recordId: crypto.randomUUID() })
    return
  }
  await action(kind, enabled(kind) ? 'done' : 'enable')
}
async function openGoalEditor() {
  if (pending.value) return
  await props.revealDetails?.()
  goalMl.value = String(props.data.settings.hydrationPlan.goalMl)
  goalError.value = ''; error.value = ''
  await nextTick()
  goalEditor.value?.showModal()
  goalInput.value?.focus()
  goalInput.value?.select()
}
function closeGoalEditor() {
  if (!pending.value) goalEditor.value?.close()
}
async function saveGoal() {
  if (pending.value) return
  if (!validGoal.value) {
    goalError.value = '请输入 500–5000 ml 的整数'
    goalInput.value?.focus()
    return
  }
  pending.value = true
  goalError.value = ''
  try {
    await api.wellness.setHydrationGoal(goalValue.value)
    feedback.value = `每日饮水目标已设为 ${goalValue.value}ml`
    menuFeedback.value = feedback.value
    menuFailed.value = false
    menuFeedbackUntil.value = Date.now() + 2500
  } catch { goalError.value = '保存失败，目标未更改，请重试' }
  finally { pending.value = false }
  await nextTick()
  if (goalError.value) goalInput.value?.focus()
  else goalEditor.value?.close()
}
onMounted(async () => {
  disposeFeedback=api.wellness.onFeedback(result=>{error.value='';menuFeedback.value=result.message;menuFailed.value=result.failed;menuFeedbackUntil.value=Date.now()+5000})
  disposeState = api.wellness.onChanged(state => { snapshot.value = state })
  disposeNavigation = api.events.onNavigate(section => {if(section==='wellness:snooze:hydration')void action('hydration','snooze');if(section==='wellness:snooze:sedentary')void action('sedentary','snooze')})
  timer = window.setInterval(() => { now.value = Date.now() }, 1000)
  try { snapshot.value = await api.wellness.get() } catch { error.value = '提醒状态暂不可用' }
})
onBeforeUnmount(() => { disposeFeedback?.();disposeState?.(); if (timer) window.clearInterval(timer); disposeNavigation?.() })
</script>

<template>
  <section class="wellness-controls" :class="{'physics-active':physicsActive}" aria-label="健康互动">
    <HealthPhysics :cup="cupSvg" :spine="spineSvg" :wet="cupOverflowing" :spill="waterEffects.spill" :flooding="waterEffects.flood" :separation="spineEffects.separation" :paused="snapshot.paused"
      :near-due="enabled('sedentary') && !spine.snoozed && spine.percent >= 95 && spine.percent < 100"
      :clock-start="snapshot.state.sedentary?.startedAt" :recovery-id="recoveryId" @enabled="physicsActive=$event" @pieces="fallingBones=$event"/>
    <div class="health-control activity-control">
    <button class="health-icon spine-icon" :style="{'--overdue-color':spineEffects.color}" :class="{ disabled: !enabled('sedentary'), overdue: spine.overdue }" :disabled="pending" :title="`点击完成活动；${label('sedentary')}。右键设置`" :aria-label="`完成活动；${label('sedentary')}`" aria-haspopup="menu" @click="complete('sedentary')" @keydown.shift.f10.prevent="context('sedentary')" @contextmenu.prevent="context('sedentary')">
      <svg class="activity-ring" viewBox="0 0 40 40" aria-hidden="true">
        <circle class="activity-track" cx="20" cy="20" r="18"/>
        <circle v-if="enabled('sedentary')" cx="20" cy="20" r="18" pathLength="1" stroke-dasharray="1" :stroke-dashoffset="1 - Math.min(1, spine.progress)" transform="rotate(-90 20 20)"/>
      </svg>
      <svg ref="spineSvg" class="spine-visual" viewBox="0 0 30 54" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
        <g v-for="(bone, i) in vertebrae" :key="i"
           :transform="`translate(${bone.x} ${bone.y})`">
          <g class="bone-flight">
          <g class="vertebra" :class="{loose: bone.looseness > 0}" :style="{
            '--shake-distance': `${.15 + bone.looseness * .7}px`,
            '--shake-angle': `${1 + bone.looseness * 7}deg`,
            '--shake-duration': `${1.2 - bone.looseness * .7}s`
          }">
            <g :transform="`rotate(${bone.angle}) scale(${bone.widthScale} ${bone.heightScale})`"
               :opacity="bone.lit || spine.overdue ? 1 : .78">
            <path d="M1.1-1 Q2.7-1.43 3.6-.88 L4.78-.19 Q5.65 0 5.64.60 Q5.53 1.27 4.66 1.19 L2.53.94 Q1.8.87 1.08 1.26Z" fill="currentColor" fill-opacity=".75"/>
            <path class="vertebra-shape" d="M-5.04-1.30 Q-4.95-2.15-3.70-2.09 Q-1.70-1.87.72-2.03 Q2.20-2.14 2.45-1.12 Q2.57-.72 2.36-.08 Q2.23.34 2.42.91 Q2.64 2.00 1.21 2.08 Q-1.04 1.91-3.75 2.12 Q-5.1 2.14-5.17 1.08 Q-4.88.03-5.04-1.30Z" fill="currentColor"
                  :class="{separated: bone.separated, falling: fallingBones.includes(i)}"/>
            <path d="M-3.82-1.16 Q-2.11-.99-.21-1.10" stroke="#fff" stroke-opacity=".28" stroke-width=".57" stroke-linecap="round" fill="none"/>
            <path d="M-3.88 1.39 Q-1.91 1.18 .65 1.29" stroke="#16261d" stroke-opacity=".20" stroke-width=".62" stroke-linecap="round" fill="none"/>
            </g>
          </g>
          </g>
        </g>
      </svg>
      <span class="health-copy"><span>活动</span><small>{{ enabled('sedentary') ? `${spine.percent}%` : '未开启' }}</small></span>
    </button>
    <HealthUndoButton v-if="canUndo('sedentary')" class="activity-undo" :pending="pending" :progress="undoProgress('sedentary')" :failed="undoFailed === 'sedentary'" :completed="recentlyDone('sedentary')" aria-label="撤销最近一次活动" @undo="undoCompletion('sedentary')"/>
    </div>
    <div class="health-control hydration-control">
    <button v-if="plan" ref="goalTrigger" type="button" class="daily-reservoir" aria-label="设置今日总喝水量" aria-haspopup="dialog" :disabled="pending" :title="`每日目标 ${plan.goalMl} ml，已喝 ${plan.consumedMl} ml，剩余 ${remainingMl} ml`" @click="openGoalEditor" @contextmenu.prevent="openGoalEditor" @keydown.shift.f10.prevent="openGoalEditor">
      <svg viewBox="0 0 28 54" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
        <defs>
          <path id="daily-bottle-body" d="M9.9 9.3v4.8c0 1.9-1.55 3.5-3.1 5.5C5.1 21.7 4.4 23.7 4.4 26v22.7Q4.4 52 7.5 52h13q3.1 0 3.1-3.3V26c0-2.4-.7-4.4-2.4-6.4-1.6-2-3.1-3.6-3.1-5.5V9.3Z"/>
          <clipPath id="daily-bottle"><use href="#daily-bottle-body"/></clipPath>
        </defs>
        <use href="#daily-bottle-body" fill="#a5dfe6" fill-opacity=".065"/>
        <g v-if="remainingMl > 0" clip-path="url(#daily-bottle)">
          <g class="reservoir-fill" :style="{transform: `translateY(${bottleSurfaceY}px)`}">
            <rect x="4" width="20" height="43" fill="url(#health-glass-water)"/>
            <path d="M4.6 0h18.8" stroke="#bce5e4" stroke-width="1"/>
          </g>
        </g>
        <g class="bottle-outline" fill="none" stroke-linejoin="round" stroke-linecap="round">
          <use href="#daily-bottle-body" stroke="#add1d8" stroke-width="1.35"/>
          <rect x="9.15" y="2.9" width="9.7" height="6.45" rx="1.6" fill="#517077" stroke="#bcd5d9" stroke-width="1.3"/>
          <path d="M10.95 6.9h6.1" stroke="#b6d3d5" stroke-opacity=".76" stroke-width=".75"/>
          <path d="M6.6 26.2v17.6" stroke="#d6eff2" stroke-opacity=".37" stroke-width=".8"/>
        </g>
      </svg>
      <span class="health-copy daily-copy"><small>已喝 <b>{{ plan.consumedMl }}</b><em>ml</em></small><small>剩余 <b>{{ remainingMl }}</b><em>ml</em></small></span>
    </button>
    <div class="health-control water-control">
    <button class="health-icon water-icon" :class="{ 'cup-ready': cupIsFull }" :disabled="pending" :title="`${cupActionLabel}，水杯容量 ${cupCapacity} ml。${label('hydration')}。右键设置`" :aria-label="`${cupActionLabel}。${label('hydration')}。右键设置`" aria-haspopup="menu" @click="complete('hydration')" @keydown.shift.f10.prevent="context('hydration')" @contextmenu.prevent="context('hydration')">
      <svg ref="cupSvg" class="water-cup" viewBox="0 0 32 54" preserveAspectRatio="xMidYMax meet" role="img" :aria-label="`当前杯水量 ${currentCupMl}ml，${label('hydration')}`">
        <defs>
          <linearGradient id="health-glass-water"><stop stop-color="#70b4bf"/><stop offset=".74" stop-color="#78bcc7"/><stop offset="1" stop-color="#65a4b2"/></linearGradient>
          <path id="health-cup-body" d="M2.4 11.9q1.05 16 3.3 35.9.33 4.05 3.65 4.2 4.35.4 8.15-.01 2.5-.34 2.88-3.54l3.17-36.55"/>
          <clipPath id="health-cup"><use href="#health-cup-body"/></clipPath>
        </defs>
        <path d="M23.1 18.1q7.35-1.4 7.25 4.7.15 7.5-4.63 10.78-1.52.97-4.07 1.32" fill="none" stroke="#abcfd6" stroke-width="1.55" stroke-linecap="round"/>
        <use href="#health-cup-body" fill="#a8d7e3" fill-opacity=".065"/>
        <g v-if="currentCupMl > 0" clip-path="url(#health-cup)">
          <g class="water-fill" :transform="`translate(0 ${40.4 * (1 - cupFill)})`">
            <rect v-if="cupIsFull" x="1" y="11.8" width="24" height="42" fill="url(#health-glass-water)"/>
            <g v-else class="water-slosh" :style="{'--cup-tilt':`${4 * cupWaveScale}deg`}">
              <path class="water-wave" :d="`M-26 11.8q7 ${-1.5 * cupWaveScale} 14 0t14 0t14 0t14 0t14 0t14 0v45h-84Z`" fill="url(#health-glass-water)" stroke="#c2e6e8" stroke-width=".9"/>
            </g>
          </g>
        </g>
        <g class="cup-outline" stroke-linecap="round" fill="none">
          <use href="#health-cup-body" stroke="#b0d5dd" stroke-width="1.32"/>
          <ellipse class="cup-rim" :class="{'cup-full-surface':cupIsFull}" cx="12.975" cy="11.8" rx="10.58" ry="2.65" :fill="cupIsFull ? 'url(#health-glass-water)' : 'none'" stroke="#bbdde1" stroke-width="1.25"/>
          <path d="M5.7 15.8l1.78 20.4" stroke="#d8eff1" stroke-opacity=".42" stroke-width=".76"/>
          <path d="M7.23 48.2q6 1.35 11.56.03" stroke="#9fbec5" stroke-opacity=".68" stroke-width=".93"/>
        </g>
        <g v-if="cupOverflowing" class="overflow"><path d="M2.4 12Q-.3 16 .9 21m22.6-9q4.1 4.3 3.2 9" fill="none" stroke="#78cbdc" stroke-linecap="round" :stroke-width=".8+waterEffects.spill*1.2" :opacity=".4+waterEffects.spill*.4"/></g>
      </svg>
      <span class="health-copy"><span>喝水</span><small>{{ currentCupMl }}<em>ml</em></small></span>
    </button>
    <HealthUndoButton v-if="canUndo('hydration')" class="water-undo" :pending="pending" :progress="undoProgress('hydration')" :failed="undoFailed === 'hydration'" :completed="recentlyDone('hydration')" aria-label="撤销最近一次喝水" @undo="undoCompletion('hydration')"/>
    </div>
    </div>
    <dialog ref="goalEditor" class="health-popover goal-editor" aria-labelledby="bottle-goal-heading" :aria-busy="pending" @cancel.prevent="closeGoalEditor" @close="goalTrigger?.focus({preventScroll:true})">
    <form @submit.prevent="saveGoal">
      <div class="goal-editor-heading"><label id="bottle-goal-heading" for="bottle-hydration-goal">每日饮水目标</label><button type="button" class="goal-editor-close" aria-label="取消设置" title="取消设置（Esc）" :disabled="pending" @click="closeGoalEditor"><AssistantIcon name="close"/></button></div>
      <div class="goal-editor-fields"><div class="goal-editor-amount" :class="{invalid:goalError && !validGoal}"><input id="bottle-hydration-goal" ref="goalInput" v-model="goalMl" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" aria-label="今日总喝水量毫升" aria-describedby="bottle-goal-message" :aria-invalid="Boolean(goalError) && !validGoal" :disabled="pending" @input="goalError=''"/><span aria-hidden="true">ml</span></div><button type="submit" :disabled="pending">{{ pending ? '保存中…' : '保存' }}</button></div>
      <p id="bottle-goal-message" class="goal-editor-message" :class="{'goal-editor-error':goalError}" :role="goalError ? 'alert' : undefined">{{ goalError || '500–5000 ml · 保留已喝水量' }}</p>
    </form>
    </dialog>
    <span class="health-feedback" :role="undoFailed ? 'alert' : 'status'">{{ undoFailed ? undoLabel : feedback }}</span><span v-if="error" class="health-error" role="alert">{{ error }}</span><span v-else-if="menuFeedback && (menuFailed || now<menuFeedbackUntil)" class="health-error" :class="{'health-success':!menuFailed}" :role="menuFailed?'alert':'status'">{{menuFeedback}}</span>
  </section>
</template>

<style scoped>
.wellness-controls ::selection{background:transparent;color:inherit}
.daily-reservoir{cursor:pointer;font-family:inherit;line-height:inherit}
.health-popover.goal-editor{position:fixed;inset:4px;margin:0;width:auto;max-width:360px;max-height:calc(100vh - 8px);box-sizing:border-box;overflow:auto;padding:3px 8px;border-color:#516b5e;border-radius:6px;background:#202a25;color:#edf5ef;font:12px 'Microsoft YaHei UI',sans-serif;cursor:default;scrollbar-width:thin;scrollbar-color:#7fa38f #202a25}
.goal-editor::backdrop{background:#101b1659}
.goal-editor[open]>form{display:flex;flex-direction:column;gap:3px}
.goal-editor-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:18px;color:#d4e5d9;font-size:12px;line-height:18px;font-weight:600}
.goal-editor .goal-editor-close{display:grid;place-items:center;flex:none;width:20px;height:18px;padding:0;border-radius:4px;background:transparent;color:#c0d3c6}
.goal-editor-close svg{width:14px;height:14px}
.goal-editor-fields{display:grid;grid-template-columns:minmax(0,1fr) 64px;gap:8px;align-items:stretch}
.goal-editor-amount{display:flex;align-items:center;gap:6px;min-width:0;height:26px;box-sizing:border-box;padding:0 9px;border:1px solid #6b8877;border-radius:4px;background:#15231c}
.goal-editor-amount:focus-within{border-color:#bce9cc;outline:1px solid #bce9cc;outline-offset:0}
.goal-editor-amount.invalid{border-color:#efaa9e;outline-color:#efaa9e}
.goal-editor-fields input{min-width:0;width:100%;padding:0;border:0;outline:0;background:transparent;color:#f0f8f3;font:600 18px/22px 'Microsoft YaHei UI',sans-serif;font-variant-numeric:tabular-nums;user-select:text;caret-color:#bce9cc}
.goal-editor-fields input::selection{background:#bce9cc;color:#14291e}
.goal-editor-amount>span{flex:none;color:#bbd0c2;font-size:11px}
.goal-editor .goal-editor-fields button{min-height:26px;padding:2px;border-radius:4px;background:#a9d9bf;color:#14291e;font-size:12px;font-weight:600;line-height:18px}
.goal-editor .goal-editor-fields button:hover:not(:disabled){background:#bce9cc}
.goal-editor .goal-editor-fields button:active:not(:disabled){background:#95c7ac}
.goal-editor .goal-editor-fields button:disabled{background:#7fa38f;color:#13251b;opacity:1}
.goal-editor button:disabled{cursor:wait;opacity:.6}
.goal-editor .goal-editor-message{min-height:11px;margin:0;color:#bdd2c4;font-size:10px;line-height:11px}
.goal-editor .goal-editor-error{color:#ffd0c7}
.health-success{color:#d4eadc!important}
.vertebra.loose{transform-box:fill-box;transform-origin:center;animation:bone-loosen var(--shake-duration) ease-in-out infinite}
@keyframes bone-loosen{0%,42%,100%{transform:translateX(0) rotate(0)}8%,24%{transform:translateX(calc(-1 * var(--shake-distance))) rotate(calc(-1 * var(--shake-angle)))}16%,32%{transform:translateX(var(--shake-distance)) rotate(var(--shake-angle))}}



.health-error{position:absolute;bottom:100%;left:8px;right:8px;padding:7px;background:#25342c;color:#ffd0c7;font-size:11px}
.health-control { position:relative; min-width:0; }
.activity-control { grid-column:1; }
.daily-reservoir { grid-column:2; }
.water-control { grid-column:3; }
.health-control>.health-icon { width:100%; height:100%; }
.wellness-controls .activity-undo,.wellness-controls .water-undo { position:absolute; right:0; top:0; }
.hydration-control{display:contents}
.health-icon,.daily-reservoir {
  display:grid; grid-template-rows:40px 32px; justify-items:center; align-items:center;
  min-width:0; position:relative; padding:0; border:0; border-radius:5px;
  background:transparent; color:inherit; cursor:pointer; font:inherit;
}
.daily-reservoir { color:#b3e4ed; }
.health-icon>svg,.daily-reservoir>svg {
  grid-area:1/1; height:36px; width:24px; overflow:visible;
  filter:drop-shadow(0 1px 2px #0e1718a0); transition:filter 140ms ease-out;
}
.health-icon>.activity-ring { width:38px; height:38px; fill:none; stroke:currentColor; stroke-width:1.15; stroke-linecap:round; }
.activity-track { opacity:.16; }
.health-copy {
  grid-area:2/1; display:grid; justify-items:start; text-align:left;
  white-space:nowrap; font-variant-numeric:tabular-nums; text-shadow:0 1px 2px #0e1718a0;
  animation:health-copy-in 150ms cubic-bezier(.22,.61,.36,1) both;
}
@keyframes health-copy-in { from { opacity:0; transform:translateY(-3px); } to { opacity:1; transform:translateY(0); } }
.health-copy>span { font-size:10px; line-height:14px; }
.daily-copy small{font-size:10px;line-height:14px;color:#bdd7dc}
.daily-copy b{font-weight:500;color:#d6e8eb}
.daily-copy em,.water-icon em{font-style:normal;font-size:.85em;margin-left:2px;font-weight:400}
.reservoir-fill{transition:transform .7s ease}


.health-feedback { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
@keyframes slosh { 0%,100% { transform:rotate(calc(-1 * var(--cup-tilt))); } 50% { transform:rotate(var(--cup-tilt)); } }
@keyframes wave { from { transform:translateX(0); } to { transform:translateX(-28px); } }

.wellness-controls { user-select:none;position:relative;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));grid-template-rows:minmax(0,1fr);column-gap:3px;padding:3px 6px;color:#c2d8ca; }
.health-icon .spine-visual { width:20px; height:32px; }
@media(prefers-reduced-motion:reduce){.bone-flight{transform:none}}
.health-icon small{display:block;margin:0;color:currentColor;font-size:13px;font-weight:600;line-height:14px;font-variant-numeric:tabular-nums}
.docked-above .health-icon,.docked-above .daily-reservoir { grid-template-rows:32px 40px; }
.docked-above :is(.health-icon,.daily-reservoir)>svg { grid-row:2; }
.docked-above .health-copy { grid-row:1; animation-name:health-copy-in-above; }
@keyframes health-copy-in-above { from { opacity:0; transform:translateY(3px); } to { opacity:1; transform:translateY(0); } }
.docked-above .wellness-controls :is(.activity-undo,.water-undo) { top:auto; bottom:20px; }
@media (max-height:48px) {
  .wellness-controls :is(.health-icon,.daily-reservoir) { grid-template-rows:40px; }
  .wellness-controls :is(.health-icon,.daily-reservoir)>svg { grid-row:1; }
  .wellness-controls :is(.health-copy,.activity-track,.activity-undo,.water-undo) { display:none; }
}
:is(.daily-reservoir,.health-icon):hover:not(:disabled)>svg { filter:brightness(1.16) drop-shadow(0 1px 3px #0e171880); }
:is(.daily-reservoir,.health-icon):active:not(:disabled)>svg { filter:brightness(.94) drop-shadow(0 1px 2px #0e1718a0); }
.health-icon:disabled,.daily-reservoir:disabled{cursor:default;opacity:.65}
.water-icon{color:#b3e4ed}
.cup-ready .water-cup,.cup-ready:hover:not(:disabled) .water-cup { filter:drop-shadow(0 0 4px #78cbdc9e); }
.spine-icon{color:#c1e4bb}
.health-icon.disabled:not(:hover){color:#a8bbb0;opacity:.65}
.health-icon.overdue{color:var(--overdue-color,#f3cf9c)}
.water-slosh{transform-origin:13px 11.8px;animation:slosh 3.2s ease-in-out infinite}
.water-wave{animation:wave 2.8s linear infinite}
.water-icon.disabled .water-slosh,.water-icon.disabled .water-wave{animation-play-state:paused}
.health-popover { position:absolute; left:9px; bottom:calc(100% + 4px); z-index:8; width:calc(100vw - 20px); max-width:340px; padding:13px; background:#25342c; color:#e5eee7; border:1px solid #718b78; border-radius:5px; font-size:11px; }.health-popover p { margin:9px 0; line-height:1.7; }.health-popover button { border:0; border-radius:3px; padding:5px 7px; background:#ffffff13; color:inherit; font:inherit; cursor:pointer; }.health-popover button:hover { background:#ffffff24; }.health-popover .health-note { color:#c6d6ca; font-size:10px; }.health-popover [role=alert] { color:#ffd0c7; }.wellness-controls button:focus-visible { outline:2px solid #c5e6ce; outline-offset:1px; }@media(prefers-reduced-motion:reduce) { .wellness-controls * { animation:none !important; transition:none !important; } }
</style>
