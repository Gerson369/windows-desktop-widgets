export const shutdownDelayLimit = 24 * 60
export const shutdownReminderMs = 60_000

export type ShutdownTimerState =
  | { status: 'idle' }
  | { status: 'scheduled'; deadline: number }
  | { status: 'shutting-down' }
