// Every page has its own URL: /?users, /?profile, /?statistics, and
// /?board=<title> for boards (BoardsView keeps that one up to date).
export type View = 'home' | 'users' | 'boards' | 'profile'

const PAGE_KEYS: Record<Exclude<View, 'boards'>, string> = {
  home: 'statistics',
  users: 'users',
  profile: 'profile',
}

// The page a query string asks for, ignoring case. Anything unknown is boards.
export const viewFromSearch = (search: string): View => {
  const keys = [...new URLSearchParams(search).keys()].map((key) => key.toLowerCase())
  const pages = Object.keys(PAGE_KEYS) as (keyof typeof PAGE_KEYS)[]
  return pages.find((page) => keys.includes(PAGE_KEYS[page])) ?? 'boards'
}

export const urlForView = (view: View) =>
  view === 'boards' ? window.location.pathname : `?${PAGE_KEYS[view]}`

// Google always returns to "/", so the page asked for waits in this tab's
// storage while the user signs in.
const RETURN_TO_KEY = 'mission-board-return-to'

export const saveReturnTo = () =>
  window.sessionStorage.setItem(RETURN_TO_KEY, window.location.search)

// Used once, and only when the URL does not already ask for something.
export const restoreReturnTo = () => {
  const search = window.sessionStorage.getItem(RETURN_TO_KEY)
  window.sessionStorage.removeItem(RETURN_TO_KEY)
  if (search && !window.location.search) {
    window.history.replaceState(null, '', search)
  }
}
