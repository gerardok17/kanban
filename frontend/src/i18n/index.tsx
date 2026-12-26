'use client'

import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { en, type Texts } from '@/i18n/en'
import { es } from '@/i18n/es'
import { columnKey, type Column } from '@/lib/kanban'
import type { Language } from '@/lib/languages'

export type { Texts }

export const TEXTS: Record<Language, Texts> = { en, es }

const LanguageContext = createContext<Language>('en')

type LanguageProviderProps = { language: Language; children: ReactNode }

// Shows everything inside it in `language`; changing it updates the screen at
// once. Also tells the browser (screen readers, spell checking) which it is.
export const LanguageProvider = ({ language, children }: LanguageProviderProps) => {
  useEffect(() => {
    document.documentElement.lang = language
  }, [language])

  return <LanguageContext.Provider value={language}>{children}</LanguageContext.Provider>
}

// The user's language, for dates. Outside a provider it is English.
export const useLanguage = () => useContext(LanguageContext)

// The app's texts in the user's language: `const t = useTexts()`, then
// `t.common.save`.
export const useTexts = () => TEXTS[useLanguage()]

// The server's reason for refusing a request, when it is one the app has a text
// for (under `server`, by code); undefined otherwise.
export type ServerReason = keyof Texts['server']

export const serverReason = (error: unknown): ServerReason | undefined => {
  const code = (error as { code?: string } | null)?.code
  return code !== undefined && Object.hasOwn(en.server, code) ? (code as ServerReason) : undefined
}

// A column's name in the user's language.
export const columnName = (t: Texts, column: Pick<Column, 'id' | 'title'>) => {
  const key = columnKey(column.id)
  return key ? t.columns[key] : column.title
}
