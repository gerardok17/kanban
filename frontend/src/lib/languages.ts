// The languages a user can choose, each named in itself. The keys mirror
// UserLanguage in the API.
export const LANGUAGES = { en: 'English', es: 'Español' } as const

export type Language = keyof typeof LANGUAGES
