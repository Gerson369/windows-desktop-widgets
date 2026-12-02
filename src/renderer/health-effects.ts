export function panelFloodLevel(percent: number, overdue: boolean, index: number): number {
  if (!overdue || !Number.isFinite(percent) || !Number.isInteger(index) || index < 0) return 0
  return Math.max(0, Math.min(1, (percent / 100 - 1) / 3 - index))
}

export function healthEffects(percent: number, overdue: boolean) {
  const excess = overdue ? Math.max(0, percent / 100 - 1) : 0
  const severity = Math.min(1, excess / 2)
  const color = overdue ? `rgb(244, ${Math.round(207 - 57 * severity)}, ${Math.round(156 - 96 * severity)})` : undefined
  const fallenCount = overdue ? Math.min(10, Math.max(0, Math.floor((percent - 100) / 10))) : 0
  const looseness = overdue && fallenCount < 10 ? Math.max(0, Math.min(1, (percent - 100 - fallenCount * 10) / 10)) : 0
  return { color, severity, spill: Math.min(1, excess), flood: panelFloodLevel(percent, overdue, 0), separation: fallenCount / 10, looseness }
}
export function spineSegments(progress: number, separation: number, looseness = 0) {
  const fallenCount = Math.round(separation * 10)
  return Array.from({ length: 10 }, (_, index) => {
    const t = index / 9
    const phase = 2.25 * Math.PI * t - .07
    const x = 14.55 - 1.85 * Math.cos(phase)
    const y = 4.35 + index * 5.11
    const slope = 1.85 * 2.25 * Math.PI * Math.sin(phase) / (9 * 5.11)
    return {
      x, y, widthScale: .86 + .26 * t, heightScale: .91 + .1 * t,
      angle: -Math.atan(slope) * 180 / Math.PI * .58, separated: index < fallenCount,
      lit: index >= 10 - Math.round(progress * 10),
      looseness: index === fallenCount ? looseness : 0
    }
  })
}

export function waterOverflowEffects(percent: number, overdue: boolean) {
  return { ...healthEffects(percent, overdue), color: '#78cbdc' }
}
