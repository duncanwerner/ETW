import * as THREE from 'three'
import { DEFAULT_HEMISPHERE, type Hemisphere } from '../world/map-store.ts'
import { PATH_TILT, skyBrightness, sunHeight } from '../world/sun.ts'

const SUN_INTENSITY = 3
const MOON_INTENSITY = 0.5
const SKY_INTENSITY_DAY = 1.5
const SKY_INTENSITY_NIGHT = 0.6

const SUN_HIGH = new THREE.Color(0xfff1dc)
const SUN_LOW = new THREE.Color(0xff8a3c)
const MOON = new THREE.Color(0x9db8ff)
const SKY_DAY = new THREE.Color(0xbfd8ff)
const SKY_NIGHT = new THREE.Color(0x4a66b0)
const GROUND_DAY = new THREE.Color(0x4a4030)
const GROUND_NIGHT = new THREE.Color(0x1c2233)

/**
 * Lights the scene for a time of day. The sun rises at 6:00 in the east (+x),
 * passes overhead to the south (+z) at noon, or to the north in the southern
 * hemisphere, and sets at 18:00 in the west. The moon is always opposite. One
 * light serves as both: it is dark whenever they trade places at the horizon,
 * so the switch can't be seen.
 */
export class Daylight {
  /** Unit vector toward the sun or the moon, whichever is up. */
  readonly direction = new THREE.Vector3()
  /** Direct light from the sun or the moon. SunShadow aims it. */
  readonly direct = new THREE.DirectionalLight()
  /** Soft light from the sky, and reflected from the ground. */
  readonly ambient = new THREE.HemisphereLight()

  /** Sets the time of day in hours, from 0 to 24. */
  setHour(hour: number, hemisphere: Hemisphere = DEFAULT_HEMISPHERE): void {
    const south = hemisphere === 'northern' ? 1 : -1
    const angle = ((hour - 6) / 12) * Math.PI
    const sun = this.direction.set(
      Math.cos(angle),
      sunHeight(hour),
      south * Math.sin(angle) * Math.cos(PATH_TILT),
    )
    const height = sun.y
    const { smoothstep } = THREE.MathUtils

    if (height >= 0) {
      this.direct.intensity = SUN_INTENSITY * smoothstep(height, 0, 0.25)
      this.direct.color.lerpColors(SUN_LOW, SUN_HIGH, smoothstep(height, 0, 0.5))
    } else {
      sun.negate()
      this.direct.intensity = MOON_INTENSITY * smoothstep(-height, 0, 0.25)
      this.direct.color.copy(MOON)
    }

    const day = skyBrightness(hour)
    this.ambient.intensity = THREE.MathUtils.lerp(SKY_INTENSITY_NIGHT, SKY_INTENSITY_DAY, day)
    this.ambient.color.lerpColors(SKY_NIGHT, SKY_DAY, day)
    this.ambient.groundColor.lerpColors(GROUND_NIGHT, GROUND_DAY, day)
  }
}
