import { Solar } from 'lunar-typescript'

export function almanacDateKey(timestamp: number, timeZone?: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en', {
      calendar: 'gregory',
      numberingSystem: 'latn',
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(timestamp)
    const { year, month, day } = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
    return `${year.padStart(4, '0')}-${month}-${day}`
  } catch {
    return ''
  }
}

export function dailyAlmanac(dateKey: string): { yi: string[]; ji: string[] } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null
  const date = new Date(`${dateKey}T00:00:00Z`)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== dateKey) return null
  try {
    const lunar = Solar.fromYmd(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()).getLunar()
    return { yi: lunar.getDayYi(), ji: lunar.getDayJi() }
  } catch {
    return null
  }
}
