export type AppIconStyle = 'organizer' | 'window'

export const normalizeAppIcon = (value: unknown): AppIconStyle =>
  value === 'window' ? 'window' : 'organizer'
