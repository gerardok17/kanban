import { restoreReturnTo, saveReturnTo, viewFromSearch } from '@/lib/pageUrl'

describe('viewFromSearch', () => {
  it.each([
    ['?users', 'users'],
    ['?profile', 'profile'],
    ['?statistics', 'home'],
    ['?Users=', 'users'],
    ['?board=Users', 'boards'],
    ['?abcde', 'boards'],
    ['', 'boards'],
  ])('%s opens %s', (search, view) => {
    expect(viewFromSearch(search)).toBe(view)
  })
})

describe('the page to return to after signing in', () => {
  beforeEach(() => window.sessionStorage.clear())

  it('is restored once', () => {
    window.history.replaceState(null, '', '/?board=Hyperion')
    saveReturnTo()
    window.history.replaceState(null, '', '/')
    restoreReturnTo()
    expect(window.location.search).toBe('?board=Hyperion')

    window.history.replaceState(null, '', '/')
    restoreReturnTo()
    expect(window.location.search).toBe('')
  })

  it('never replaces a page the URL already asks for', () => {
    window.history.replaceState(null, '', '/?users')
    saveReturnTo()
    window.history.replaceState(null, '', '/?profile')
    restoreReturnTo()
    expect(window.location.search).toBe('?profile')
  })
})
