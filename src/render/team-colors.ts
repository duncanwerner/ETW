import * as THREE from 'three'

/** Teams to choose from in the editor, with their colors. Maps may have others. */
export const TEAM_COLORS: Readonly<Record<string, string>> = {
  blue: '#3f7fe0',
  red: '#d8432f',
  green: '#3fae4c',
  yellow: '#e3b72c',
}

/** The color of a team, which is always the same for the same name. */
export function teamColor(team: string): THREE.Color {
  if (Object.hasOwn(TEAM_COLORS, team)) return new THREE.Color(TEAM_COLORS[team])
  let hash = 0
  for (const character of team) hash = (hash * 31 + character.codePointAt(0)!) % 360
  return new THREE.Color().setHSL(hash / 360, 0.6, 0.5)
}
