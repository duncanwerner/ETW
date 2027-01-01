/** How high the sun stands at noon, in radians. */
export const PATH_TILT = (61 * Math.PI) / 180

/** How well vision works by the light of the moon, compared to daylight. */
export const MOONLIGHT = 0.2

/** Height of the sun in the sky at an hour from 0 to 24: 1 if overhead, and below 0 at night. */
export function sunHeight(hour: number): number {
  return Math.sin(((hour - 6) / 12) * Math.PI) * Math.sin(PATH_TILT)
}

/** How bright the sky is, from 0 at night to 1. It brightens before sunrise and stays light after sunset. */
export function skyBrightness(hour: number): number {
  const t = Math.min(Math.max((sunHeight(hour) + 0.25) / 0.55, 0), 1)
  return t * t * (3 - 2 * t)
}

/** The share of its range that vision has without lamps. */
export function lightAt(hour: number): number {
  return MOONLIGHT + (1 - MOONLIGHT) * skyBrightness(hour)
}
