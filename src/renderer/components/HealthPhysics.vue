<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { stepBody, type PhysicsBody } from '../health-physics'
import HydrationFlood from './HydrationFlood.vue'

const props = defineProps<{ cup: SVGSVGElement | null; spine: SVGSVGElement | null; spill: number; flooding: number; wet: boolean; separation: number; paused: boolean; nearDue?: boolean; clockStart?: number; recoveryId?: string }>()
const emit = defineEmits<{ enabled: [value: boolean]; pieces: [ids: number[]] }>()
const canvas = ref<HTMLCanvasElement | null>(null)
const counts = ref({ water: 0, bones: 0, active: false })
interface Droplet extends PhysicsBody { splash?: boolean; floor: number }
interface Ripple { x: number; y: number; age: number }
interface FallingBone {
  id: number; body: PhysicsBody; element: SVGGElement
  homeX: number; homeY: number
  returning?: { from: PhysicsBody; elapsed: number }
}
let drops: Droplet[] = [], ripples: Ripple[] = []
const bones = new Map<number, FallingBone>()
let waitingBones: FallingBone[] = [], nextBoneAt = 0
let context: CanvasRenderingContext2D | null = null, frame = 0, last = 0, debt = 0, sequence = 0, width = 0, height = 0, metricsAt = 0
let reduced: MediaQueryList | undefined
let stretchedClock: number | undefined, lastRecovery: string | undefined
const pulses = new Set<Animation>()
const allowed = () => Boolean(context && !document.hidden && !reduced?.matches)
function resize() {
  if (!canvas.value || !context) return
  width = innerWidth; height = innerHeight
  const scale = devicePixelRatio || 1
  canvas.value.width = Math.round(width * scale); canvas.value.height = Math.round(height * scale)
  context.setTransform(scale, 0, 0, scale, 0, 0)
  for (const piece of bones.values()) piece.body.settled = false
  waitingBones = []
  synchronizeBones()
  wake()
}
function removeBone(piece: FallingBone) {
  piece.element.removeAttribute('transform')
  piece.element.removeAttribute('data-motion')
  bones.delete(piece.id)
}
function restoreStaticPose() {
  for (const piece of bones.values()) removeBone(piece)
  props.spine?.querySelectorAll('g.bone-flight[transform], g.bone-flight[data-motion]').forEach(element => {
    element.removeAttribute('transform')
    element.removeAttribute('data-motion')
  })
  waitingBones = []
  nextBoneAt = 0
  cancelPulses()
  drops = []
  ripples = []
  debt = 0
  context?.clearRect(0, 0, width, height)
  counts.value = { water: 0, bones: 0, active: false }
  emit('pieces', [])
}
function synchronizeBones(recover = false) {
  if (!props.spine || !allowed()) return
  const separated = new Set<number>()
  props.spine.querySelectorAll<SVGGElement>('g.bone-flight').forEach((element, id) => {
    if (!element.querySelector('.vertebra-shape.separated')) return
    separated.add(id)
    const active = bones.get(id)
    if (active?.returning) {
      active.returning = undefined
      active.body.settled = false
      element.dataset.motion = 'fall'
    }
    if (bones.has(id) || waitingBones.some(piece => piece.id === id)) return
    const anchor = element.parentNode as SVGGElement
    const { e: homeX, f: homeY } = anchor.transform.baseVal.getItem(0).matrix
    const box = element.getBBox()
    waitingBones.push({ id, element, homeX, homeY, body: { x: homeX, y: homeY, vx: (id % 2 ? 1 : -1) * (12 + id), vy: 0,
      width: box.width, height: box.height, angle: 0, spin: (id % 2 ? 1 : -1) * 2 } })
  })
  const lowestFallen = recover ? Math.max(-1, ...bones.keys()) : -1
  for (const piece of bones.values()) {
    if (separated.has(piece.id)) continue
    if (recover && !piece.returning) {
      piece.returning = { from: { ...piece.body }, elapsed: -(lowestFallen - piece.id) * .026 }
      piece.element.dataset.motion = 'return'
    } else if (!piece.returning) removeBone(piece)
  }
  waitingBones = waitingBones.filter(piece => separated.has(piece.id))
  emit('pieces', [...bones.keys()])
}
function cancelPulses() {
  for (const animation of pulses) animation.cancel()
  pulses.clear()
}
function pulseSpine(mode: 'stretch' | 'wake') {
  cancelPulses()
  if (!allowed() || props.paused || !props.spine) return
  props.spine.querySelectorAll<SVGGElement>('.vertebra').forEach((bone, id) => {
    if (bones.has(id)) return
    const height = (9 - id) / 9
    const stretch = mode === 'stretch'
    const x = stretch ? 1 + height * 1.75 : -1.65 * height
    const y = height * (stretch ? -1.65 : -2.25)
    const angle = height * (stretch ? -3 : 2.8)
    const animation = bone.animate([
      { transform: 'none', filter: 'brightness(1)' },
      { transform: `translate(${x}px, ${y}px) rotate(${angle}deg)`, filter: stretch ? 'brightness(1)' : 'brightness(1.17)' },
      { transform: 'none', filter: 'brightness(1)' }
    ], { id: 'spine-' + mode, duration: stretch ? 780 : 430, delay: height * (stretch ? 330 : 560), easing: 'ease-in-out' })
    pulses.add(animation)
    animation.onfinish = () => pulses.delete(animation)
  })
}
function animateBones(dt: number) {
  if (!bones.size || !props.spine) return
  const matrix = props.spine.getScreenCTM()
  if (!matrix || !matrix.d) return
  const floor = (height - 3 - matrix.f) / matrix.d
  for (const piece of bones.values()) {
    const flight = piece.returning
    if (flight) {
      flight.elapsed += dt
      const t = Math.max(0, Math.min(1, flight.elapsed / .63))
      if (t === 1) {
        removeBone(piece)
        emit('pieces', [...bones.keys()])
        continue
      }
      const ease = t * t * (3 - 2 * t)
      const arc = Math.min(1.6, Math.abs(flight.from.y - piece.homeY) / 8) * Math.sin(Math.PI * ease)
      piece.body.x = flight.from.x + (piece.homeX - flight.from.x) * ease - arc
      piece.body.y = flight.from.y + (piece.homeY - flight.from.y) * ease
      piece.body.angle = flight.from.angle * (1 - ease)
    } else {
      if (piece.body.settled) continue
      piece.body = stepBody(piece.body, dt, floor, props.spine.viewBox.baseVal.width, .27)
    }
    const { x, y, angle } = piece.body
    piece.element.setAttribute('transform', `translate(${x - piece.homeX} ${y - piece.homeY}) rotate(${angle * 180 / Math.PI})`)
  }
}
function spawnDrop() {
  const rim = props.cup?.querySelector('.cup-rim')?.getBoundingClientRect()
  if (!rim) return
  const right = sequence++ % 2 === 0
  const x = right ? rim.right : rim.left
  const y = rim.top + rim.height / 2
  const surface = height * (1 - props.flooding)
  drops.push({ x, y, vx: right ? 16 : -16, vy: 0, width: 2.5, height: 5, angle: 0, spin: 0,
    floor: y < surface ? Math.min(surface, height - 3) : height - 3 })
}
function clipToIcon(svg: SVGSVGElement | null) {
  context!.save()
  if (!svg) return
  const bounds = svg.getBoundingClientRect()
  const left = Math.max(0, bounds.left - 3)
  context!.beginPath()
  context!.rect(left, 0, Math.min(width, bounds.right + 3) - left, height)
  context!.clip()
}
function draw(now: number) {
  frame = 0
  if (!allowed() || props.paused) { wake(); return }
  const dt = last ? Math.min(.04, (now - last) / 1000) : 1 / 60
  last = now
  context!.clearRect(0, 0, width, height)
  if (waitingBones.length && now >= nextBoneAt) {
    const piece = waitingBones.shift()!
    bones.set(piece.id, piece)
    piece.element.dataset.motion = 'fall'
    nextBoneAt = now + 180
    emit('pieces', [...bones.keys()])
  }
  if (props.wet) {
    debt += dt * (3 + props.spill * 12)
    while (debt >= 1 && drops.length < 64) { spawnDrop(); debt-- }
  }
  clipToIcon(props.cup)
  const nextDrops: Droplet[] = []
  for (const drop of drops) {
    const next = { ...stepBody(drop, dt, drop.floor, width, 0), floor: drop.floor, splash: drop.splash }
    if (next.landed) {
      if (!drop.splash) {
        ripples.push({ x: next.x, y: drop.floor, age: 0 })
        for (const direction of [-1, 1]) if (nextDrops.length < 64) nextDrops.push({ ...next, x: next.x, y: drop.floor - 2, vx: direction * 36, vy: -75, width: 1.5, height: 2, splash: true })
      }
      continue
    }
    nextDrops.push(next)
    context!.fillStyle = '#78cbdc'
    context!.beginPath(); context!.ellipse(next.x, next.y, next.width / 2, next.height / 2 + Math.min(2, Math.abs(next.vy) / 120), 0, 0, Math.PI * 2); context!.fill()
  }
  drops = nextDrops.slice(0, 64)
  ripples = ripples.map(ripple => ({ ...ripple, age: ripple.age + dt })).filter(ripple => ripple.age < .65).slice(-12)
  for (const ripple of ripples) {
    context!.strokeStyle = `rgba(120,203,220,${(1 - ripple.age / .65) * .65})`
    context!.beginPath(); context!.ellipse(ripple.x, ripple.y, 2 + ripple.age * 22, 1 + ripple.age * 3, 0, Math.PI, Math.PI * 2); context!.stroke()
  }
  context!.restore()
  animateBones(dt)
  if (now - metricsAt > 100) { counts.value = { water: drops.length, bones: bones.size, active: true }; metricsAt = now }
  if (props.wet || drops.length || ripples.length || waitingBones.length || [...bones.values()].some(piece => piece.returning || !piece.body.settled)) frame = requestAnimationFrame(draw)
  else { last = 0; counts.value = { water: drops.length, bones: bones.size, active: false } }
}
function wake() {
  const enabled = allowed()
  emit('enabled', enabled)
  if (reduced?.matches) restoreStaticPose()
  if (!enabled || props.paused) { if (frame) cancelAnimationFrame(frame); frame = 0; last = 0; counts.value = { ...counts.value, active: false }; return }
  if (!frame) frame = requestAnimationFrame(draw)
}
function reset() {
  if (!props.wet) { drops = []; ripples = []; debt = 0 }
  const recover = Boolean(props.recoveryId && props.recoveryId !== lastRecovery)
  if ((lastRecovery && !props.recoveryId) || props.paused || props.separation > 0) cancelPulses()
  lastRecovery = props.recoveryId
  synchronizeBones(recover)
  if (recover) pulseSpine('wake')
  wake()
}
function stretchNearDeadline() {
  if (props.nearDue && props.clockStart !== undefined && props.clockStart !== stretchedClock && !props.paused && allowed()) {
    stretchedClock = props.clockStart
    pulseSpine('stretch')
  }
}
function environmentChanged() {
  if (document.hidden && !reduced?.matches) {
    cancelPulses()
    for (const piece of bones.values()) if (piece.returning) removeBone(piece)
    emit('pieces', [...bones.keys()])
  }
  synchronizeBones(); wake(); stretchNearDeadline()
}
watch(() => props.nearDue, stretchNearDeadline, { flush: 'post' })
watch(() => [props.wet, props.spill, props.separation, props.cup, props.spine, props.paused, props.recoveryId], reset, { flush: 'post' })
onMounted(() => {
  context = canvas.value?.getContext('2d') ?? null
  reduced = matchMedia('(prefers-reduced-motion: reduce)')
  reduced.addEventListener('change', environmentChanged); document.addEventListener('visibilitychange', environmentChanged); window.addEventListener('resize', resize)
  resize(); reset(); stretchNearDeadline()
})
onBeforeUnmount(() => { cancelPulses(); if (frame) cancelAnimationFrame(frame); reduced?.removeEventListener('change', environmentChanged); document.removeEventListener('visibilitychange', environmentChanged); window.removeEventListener('resize', resize); emit('enabled', false) })
</script>
<template>
  <HydrationFlood :wet="wet" :level="flooding" :paused="paused"/>
  <canvas ref="canvas" class="health-physics" aria-hidden="true" :data-water-particles="counts.water" :data-fallen-bones="counts.bones" :data-active="counts.active"/>
</template>
<style scoped>
.health-physics{position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2}
</style>
