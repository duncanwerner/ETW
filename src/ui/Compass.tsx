const DIRECTIONS = ['N', 'E', 'S', 'W']

/** A compass rose that turns with the view, so N points north on the map. */
export function Compass(props: {
  /** The camera's rotation in radians. At 0 it faces north, and it grows turning west. */
  yaw: number
}) {
  const turn = () => (props.yaw * 180) / Math.PI
  return (
    <svg viewBox="-50 -50 100 100" role="img" aria-label="Compass">
      <circle class="face" r="48" />
      <g transform={`rotate(${turn()})`}>
        {DIRECTIONS.map((_, i) => (
          <path class="minor-point" d="M0 -20L4 -4L0 0L-4 -4z" transform={`rotate(${i * 90 + 45})`} />
        ))}
        {DIRECTIONS.map((name, i) => (
          <g class={name === 'N' ? 'point north' : 'point'} transform={`rotate(${i * 90})`}>
            <path class="light" d="M0 -29L0 0L-6 -6z" />
            <path class="dark" d="M0 -29L0 0L6 -6z" />
            {/* Turned back, so that the letters stay upright. */}
            <text transform={`translate(0 -38) rotate(${-turn() - i * 90})`}>{name}</text>
          </g>
        ))}
      </g>
    </svg>
  )
}
