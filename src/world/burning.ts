import { STATUS, type EntityStore } from './entities.ts'

/**
 * How far fire has got with an entity. One that was put out early counts as
 * partly burned, and can catch fire again. Burned out ones can't.
 */
export type BurnStage = 'intact' | 'partly burned' | 'burned out'

export function isBurning({ fields }: EntityStore, slot: number): boolean {
  return (fields.status[slot] & STATUS.burning) !== 0
}

export function burnStage(entities: EntityStore, slot: number): BurnStage {
  const { burnTime, combustible } = entities.fields
  if (isBurning(entities, slot)) return 'partly burned'
  if (burnTime[slot] === 0) return 'intact'
  return combustible[slot] ? 'partly burned' : 'burned out'
}
