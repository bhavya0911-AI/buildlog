import { createContext, useContext, useState } from 'react'

/** Small choices inside a row, such as an opened diff. They outlive the row while you look at another tab. */
export const Kept = createContext<Map<string, boolean> | null>(null)
/** The request a choice belongs to. Files and steps are only numbered within theirs. */
export const KeptIn = createContext('')

export function useKept(name: string, initial = false): [boolean, (value: boolean) => void] {
  const kept = useContext(Kept)
  const key = `${useContext(KeptIn)}/${name}`
  const [value, setValue] = useState(() => kept?.get(key) ?? initial)
  return [value, (next) => {
    if (next === initial) kept?.delete(key)
    else kept?.set(key, next)
    setValue(next)
  }]
}
