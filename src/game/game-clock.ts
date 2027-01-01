export type ClockState = 'stopped' | 'playing' | 'paused'

export interface ClockSettings {
  /** Time of day when a game starts, from 0 up to 24. Shown until then. */
  hour: number
  /** Real minutes that a full day and night take. */
  dayMinutes: number
}

/** Keeps the time in the game, which only passes while playing. */
export class GameClock {
  private settings: ClockSettings = { hour: 12, dayMinutes: 10 }
  private currentState: ClockState = 'stopped'
  /** Hours since midnight before the first day. */
  private hours = this.settings.hour

  get state(): ClockState {
    return this.currentState
  }

  /** The time of day, from 0 up to 24. */
  get hour(): number {
    return this.hours % 24
  }

  /** Counts from 1, and increases at midnight. */
  get day(): number {
    return Math.floor(this.hours / 24) + 1
  }

  /** During a game, the day length applies at once and the hour to the next game. */
  configure(settings: ClockSettings): void {
    this.settings = { ...settings }
    if (this.currentState === 'stopped') this.hours = settings.hour
  }

  /** Starts a game, or continues a paused one. */
  play(): void {
    this.currentState = 'playing'
  }

  pause(): void {
    if (this.currentState === 'playing') this.currentState = 'paused'
  }

  /** Ends the game and returns to the starting time. */
  stop(): void {
    this.currentState = 'stopped'
    this.hours = this.settings.hour
  }

  /** Call every frame with the real time that passed, in seconds. */
  advance(seconds: number): void {
    if (this.currentState !== 'playing') return
    this.hours += (seconds * 24) / (this.settings.dayMinutes * 60)
  }
}
