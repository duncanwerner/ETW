export type ClockState = 'stopped' | 'playing' | 'paused'

/**
 * The day length, in real minutes, at which everything in the game happens at
 * its usual speed. Days half as long make fires, for example, burn twice as fast.
 */
export const USUAL_DAY_MINUTES = 10

export interface ClockSettings {
  /** Time of day when a game starts, from 0 up to 24. Shown until then. */
  hour: number
  /** Real minutes that a full day and night take. Sets the speed of the whole game. */
  dayMinutes: number
}

/** Hours that pass in a second of game time. */
const HOURS_PER_SECOND = 24 / (USUAL_DAY_MINUTES * 60)

/** Keeps the time in the game, which only passes while playing. */
export class GameClock {
  private settings: ClockSettings = { hour: 12, dayMinutes: USUAL_DAY_MINUTES }
  private currentState: ClockState = 'stopped'
  /** The time of day when this game started. */
  private begin = this.settings.hour
  private elapsed = 0

  get state(): ClockState {
    return this.currentState
  }

  /** Seconds of game time since the start, as the sum of what advance() returned. */
  get seconds(): number {
    return this.elapsed
  }

  /** The time of day, from 0 up to 24. */
  get hour(): number {
    return this.hourAt(this.elapsed)
  }

  /** The time of day after some seconds of game time. Doesn't depend on the day length. */
  hourAt(seconds: number): number {
    return (this.begin + seconds * HOURS_PER_SECOND) % 24
  }

  /** The time of day when a game starts. */
  get startHour(): number {
    return this.settings.hour
  }

  /** Counts from 1, and increases at midnight. */
  get day(): number {
    return Math.floor((this.begin + this.elapsed * HOURS_PER_SECOND) / 24) + 1
  }

  /** During a game, the day length applies at once and the hour to the next game. */
  configure(settings: ClockSettings): void {
    this.settings = { ...settings }
    if (this.currentState === 'stopped') this.begin = settings.hour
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
    this.elapsed = 0
    this.begin = this.settings.hour
  }

  /**
   * Call every frame with the real time that passed, in seconds. Returns the
   * seconds of game time to move everything else on by: more when days are
   * short, and none unless playing.
   */
  advance(seconds: number): number {
    if (this.currentState !== 'playing') return 0
    const passed = (seconds * USUAL_DAY_MINUTES) / this.settings.dayMinutes
    this.elapsed += passed
    return passed
  }
}
