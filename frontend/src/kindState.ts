import type { Dispatch, SetStateAction } from 'react'
import type { DiagramKind } from './types'

/** 三种图各一份同型值时的初始袋。 */
export function emptyKindRecord<T>(value: T): Record<DiagramKind, T> {
  return { er: value, usecase: value, sequence: value }
}

/** 把 Record 袋拆成单个图种的 setter，兼容现有 hooks 的 SetStateAction。 */
export function kindSetter<T>(
  setRecord: Dispatch<SetStateAction<Record<DiagramKind, T>>>,
  kind: DiagramKind,
): Dispatch<SetStateAction<T>> {
  return (update) => {
    setRecord((current) => {
      const prev = current[kind]
      const next = typeof update === 'function' ? (update as (value: T) => T)(prev) : update
      if (Object.is(next, prev)) return current
      return { ...current, [kind]: next }
    })
  }
}
