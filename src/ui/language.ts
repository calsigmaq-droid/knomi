import { createContext, useContext, useMemo } from 'react'
import { translate } from '../locale.js'
import type { Language } from '../preferences.js'
export const LanguageContext = createContext<Language>('zh-CN')
export const translator = (language: Language) => (text: string, values?: Record<string, string | number>) =>
  translate(language, text, values)
export function useText() {
  const language = useContext(LanguageContext)
  return useMemo(() => translator(language), [language])
}
