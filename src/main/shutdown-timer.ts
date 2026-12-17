import { shutdownDelayLimit, shutdownReminderMs, type ShutdownTimerState } from '../shared/shutdown-timer'

interface ShutdownTimerActions {
  onChange(state: ShutdownTimerState): void
  onReminder(): void
  shutDown(): Promise<void>
  onError(error: unknown): void
}

export class ShutdownTimer {
  private state: ShutdownTimerState = { status: 'idle' }
  private reminded = false

  constructor(private readonly actions: ShutdownTimerActions) {}

  get snapshot(): ShutdownTimerState {
    return this.state
  }

  schedule(minutes: unknown, now: number): void {
    if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > shutdownDelayLimit) {
      throw new Error(`请输入 1–${shutdownDelayLimit} 分钟的整数。`)
    }
    if (this.state.status !== 'idle') throw new Error('已有定时关机，请先取消。')
    this.reminded = false
    this.setState({ status: 'scheduled', deadline: now + minutes * 60_000 })
    this.remindIfDue(minutes * 60_000)
  }

  cancel(): void {
    if (this.state.status === 'scheduled') this.setState({ status: 'idle' })
  }

  async tick(now: number): Promise<void> {
    if (this.state.status !== 'scheduled') return
    const remaining = this.state.deadline - now
    if (remaining > 0) {
      this.remindIfDue(remaining)
      return
    }
    // A late tick after a system clock jump or a long pause must not shut down unexpectedly.
    if (remaining < -shutdownReminderMs || !this.reminded) {
      this.cancel()
      return
    }
    this.setState({ status: 'shutting-down' })
    try {
      await this.actions.shutDown()
    } catch (error) {
      this.actions.onError(error)
    } finally {
      this.setState({ status: 'idle' })
    }
  }

  private remindIfDue(remaining: number): void {
    if (this.reminded || remaining > shutdownReminderMs) return
    this.reminded = true
    this.actions.onReminder()
  }

  private setState(state: ShutdownTimerState): void {
    this.state = state
    this.actions.onChange(state)
  }
}
