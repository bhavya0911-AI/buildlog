import { useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { rowMemory, type RowMemory } from '@/hooks/use-rows'

/** Where someone was on a page: its choices, its rows and what is open in them. Held by whatever outlives the page. */
export interface Place { values: Map<string, unknown>; rows: RowMemory; kept: Map<string, boolean> }
export const newPlace = (): Place => ({ values: new Map(), rows: rowMemory(), kept: new Map() })

/** State that is still there when the page comes back. */
export function usePlaced<T>(place: Place, key: string, initial: () => T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => (place.values.has(key) ? (place.values.get(key) as T) : initial()))
  place.values.set(key, value)
  return [value, setValue]
}

/** The same for a ref. */
export function usePlacedRef<T>(place: Place, key: string, initial: () => T): RefObject<T> {
  const ref = useRef<T>(null as T)
  const ready = useRef(false)
  if (!ready.current) {
    ready.current = true
    ref.current = place.values.has(key) ? (place.values.get(key) as RefObject<T>).current : initial()
    place.values.set(key, ref)
  }
  return ref
}

/** One place for as long as the component lives, unless it is given one. */
export function useOwnPlace(given?: Place): Place {
  const [own] = useState(newPlace)
  return given ?? own
}
