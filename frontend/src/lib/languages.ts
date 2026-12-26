// The languages a user can choose, each named in itself. The keys mirror
// UserLanguage in the API.
export const LANGUAGES = { en: 'English', es: 'Español' } as const

export type Language = keyof typeof LANGUAGES

const isLanguage = (value: string | null): value is Language =>
  value !== null && Object.hasOwn(LANGUAGES, value)

// The user's language is stored with their account. This browser also keeps the
// last one it used, so the app starts in it instead of flashing English while
// the session loads.
const LANGUAGE_KEY = 'mission-board-language'

export const lastLanguage = (): Language => {
  const saved = window.localStorage.getItem(LANGUAGE_KEY)
  return isLanguage(saved) ? saved : 'en'
}

export const rememberLanguage = (language: Language) =>
  window.localStorage.setItem(LANGUAGE_KEY, language)
