import { TEAM_COLORS } from '../render/team-colors.ts'

/** Chooses a team. Includes the current one, even if the editor doesn't offer it. */
export function TeamSelect(props: { team: string; onChange: (team: string) => void }) {
  const teams = () => [...new Set([...Object.keys(TEAM_COLORS), props.team])]
  return (
    <label class="slider">
      Team
      <select
        onChange={(e) => {
          props.onChange(teams()[e.currentTarget.selectedIndex])
          e.currentTarget.blur() // Gives the keyboard back to the camera.
        }}
      >
        {teams().map((team) => (
          <option selected={team === props.team}>{team}</option>
        ))}
      </select>
    </label>
  )
}
