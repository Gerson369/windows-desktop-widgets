export type UpdateEdition = 'setup' | 'portable'

export interface AppUpdateResult {
  status: 'current' | 'available' | 'installing' | 'error'
  version?: string
  currentEdition?: UpdateEdition
  editions?: UpdateEdition[]
  message?: string
}
