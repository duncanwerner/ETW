import type { Region } from '../world/heightmap.ts'

/** A finished edit. Undo and redo return the height samples they changed, if any. */
export interface Edit {
  /** Approximate memory use. */
  bytes: number
  undo: () => Region | undefined
  redo: () => Region | undefined
}

const MAX_BYTES = 128 * 1024 * 1024

/** Undo history shared by all editing tools. */
export class History {
  private undoStack: Edit[] = []
  private redoStack: Edit[] = []

  get canUndo(): boolean {
    return this.undoStack.length > 0
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0
  }

  /** Records an edit that was just made, dropping the oldest if memory runs low. */
  push(edit: Edit): void {
    this.undoStack.push(edit)
    this.redoStack = []
    let bytes = edit.bytes
    for (let i = this.undoStack.length - 2; i >= 0; i--) {
      bytes += this.undoStack[i].bytes
      if (bytes > MAX_BYTES) {
        this.undoStack.splice(0, i + 1)
        break
      }
    }
  }

  undo(): Region | undefined {
    const edit = this.undoStack.pop()
    if (!edit) return undefined
    this.redoStack.push(edit)
    return edit.undo()
  }

  redo(): Region | undefined {
    const edit = this.redoStack.pop()
    if (!edit) return undefined
    this.undoStack.push(edit)
    return edit.redo()
  }
}
