import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppShell } from '@/components/AppShell'
import { getSession } from '@/lib/api'

vi.mock('@/lib/api', () => ({
  getSession: vi.fn(),
  samAvatarUrl: (mood: string) => `/api/sam/avatar/${mood}`,
}))
// The views are not under test here; stub them so no data is fetched.
vi.mock('@/components/BoardsView', () => ({
  BoardsView: ({ initialBoardId }: { initialBoardId?: string | null }) => (
    <p>Boards page{initialBoardId ? ` (${initialBoardId})` : ''}</p>
  ),
}))
vi.mock('@/components/DashboardView', () => ({ DashboardView: () => <p>Statistics page</p> }))
vi.mock('@/components/UsersView', () => ({ UsersView: () => <p>Users page</p> }))
vi.mock('@/components/ProfileView', () => ({
  ProfileView: ({
    onOpenBoard,
    onSaved,
  }: {
    onOpenBoard: (boardId: string) => void
    onSaved: (profile: { nickname: string; language: string }) => void
  }) => (
    <div>
      <p>Profile page</p>
      <button type='button' onClick={() => onOpenBoard('board-7')}>
        Open board 7
      </button>
      <button type='button' onClick={() => onSaved({ nickname: 'Ryder', language: 'en' })}>
        Save in English
      </button>
      <button type='button' onClick={() => onSaved({ nickname: 'Ryder', language: 'es' })}>
        Save in Spanish
      </button>
    </div>
  ),
}))

const signInAs = (
  role: 'admin' | 'user',
  extra: { nickname?: string; pictureUrl?: string; language?: 'en' | 'es' } = {},
) =>
  vi.mocked(getSession).mockResolvedValue({
    username: `${role}@example.com`,
    email: `${role}@example.com`,
    nickname: extra.nickname ?? null,
    pictureUrl: extra.pictureUrl ?? null,
    role,
    language: extra.language ?? 'en',
  })

const openAccountMenu = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
}

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  window.localStorage.clear()
})

describe('AppShell user administration', () => {
  it('offers Users to admins', async () => {
    signInAs('admin')
    render(<AppShell remote />)
    await screen.findByRole('button', { name: 'Account menu' })
    await openAccountMenu()

    await userEvent.click(await screen.findByRole('menuitem', { name: 'Users' }))
    expect(screen.getByText('Users page')).toBeInTheDocument()
  })

  it('hides Users from regular users', async () => {
    signInAs('user')
    render(<AppShell remote onLogout={vi.fn()} />)
    await openAccountMenu()

    // The name in "Log out" proves the session (and its role) has loaded.
    expect(await screen.findByRole('menuitem', { name: 'Log out (user)' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Users' })).not.toBeInTheDocument()
  })
})

describe('AppShell profile', () => {
  it('lists Profile between Users and Log out, and opens it', async () => {
    signInAs('admin')
    render(<AppShell remote onLogout={vi.fn()} />)
    await openAccountMenu()

    await screen.findByRole('menuitem', { name: 'Log out (admin)' })
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Users',
      'Profile',
      'Log out (admin)',
    ])
    await userEvent.click(screen.getByRole('menuitem', { name: 'Profile' }))
    expect(screen.getByText('Profile page')).toBeInTheDocument()
  })

  it('shows your photo, or your initials, on the account button', async () => {
    signInAs('user', { pictureUrl: 'https://lh3.googleusercontent.com/a/me' })
    const { unmount } = render(<AppShell remote />)
    const button = screen.getByRole('button', { name: 'Account menu' })
    await vi.waitFor(() =>
      expect(button.querySelector('img')).toHaveAttribute('src', 'https://lh3.googleusercontent.com/a/me'),
    )
    expect(button.querySelector('img')).toHaveAttribute('referrerpolicy', 'no-referrer')
    unmount()

    signInAs('user', { nickname: 'Pathfinder Ryder' })
    render(<AppShell remote />)
    expect(
      await within(screen.getByRole('button', { name: 'Account menu' })).findByText('PR'),
    ).toBeInTheDocument()
  })

  it('names you by your nickname once you save one', async () => {
    signInAs('user', { nickname: 'Pathfinder' })
    render(<AppShell remote onLogout={vi.fn()} />)
    await openAccountMenu()
    await screen.findByRole('menuitem', { name: 'Log out (Pathfinder)' })

    await userEvent.click(screen.getByRole('menuitem', { name: 'Profile' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save in English' }))
    await openAccountMenu()
    expect(screen.getByRole('menuitem', { name: 'Log out (Ryder)' })).toBeInTheDocument()
  })

  it('opens a board picked on the profile, then forgets it', async () => {
    signInAs('user')
    render(<AppShell remote />)
    await openAccountMenu()
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Profile' }))

    await userEvent.click(screen.getByRole('button', { name: 'Open board 7' }))
    expect(screen.getByText('Boards page (board-7)')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Boards' }))
    expect(screen.getByText('Boards page')).toBeInTheDocument()
  })
})

describe('AppShell SAM', () => {
  it("keeps SAM's button in the corner of every page", async () => {
    signInAs('user')
    render(<AppShell remote onLogout={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Open SAM' })).toBeInTheDocument()

    await openAccountMenu()
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Profile' }))
    expect(screen.getByRole('button', { name: 'Open SAM' })).toBeInTheDocument()
  })
})

describe('AppShell page URLs', () => {
  it.each([
    ['?users', 'Users page'],
    ['?profile', 'Profile page'],
    ['?statistics', 'Statistics page'],
    ['?abcde', 'Boards page'],
  ])('opens %s', async (search, page) => {
    window.history.replaceState(null, '', `/${search}`)
    signInAs('admin')
    render(<AppShell remote />)
    expect(await screen.findByText(page)).toBeInTheDocument()
  })

  it('sends regular users from Users to the boards', async () => {
    window.history.replaceState(null, '', '/?users')
    signInAs('user')
    render(<AppShell remote />)
    expect(await screen.findByText('Boards page')).toBeInTheDocument()
    expect(screen.queryByText('Users page')).not.toBeInTheDocument()
  })

  it('goes back to sign-in when the session has expired, keeping the URL', async () => {
    window.history.replaceState(null, '', '/?users')
    vi.mocked(getSession).mockRejectedValue({ status: 401 })
    const onLogout = vi.fn()
    render(<AppShell remote onLogout={onLogout} />)
    await vi.waitFor(() => expect(onLogout).toHaveBeenCalled())
    expect(window.location.search).toBe('?users')
  })

  it('updates the URL as you navigate, and follows Back', async () => {
    signInAs('admin')
    render(<AppShell remote />)
    await userEvent.click(screen.getByRole('button', { name: 'Home' }))
    expect(window.location.search).toBe('?statistics')
    await openAccountMenu()
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Profile' }))
    expect(window.location.search).toBe('?profile')

    window.history.back()
    expect(await screen.findByText('Statistics page')).toBeInTheDocument()
    expect(window.location.search).toBe('?statistics')

    await userEvent.click(screen.getByRole('button', { name: 'Boards' }))
    expect(window.location.search).toBe('')
  })
})

describe('AppShell language', () => {
  it("uses the signed-in user's language, and starts in it the next time", async () => {
    signInAs('user', { language: 'es' })
    const { unmount } = render(<AppShell remote onLogout={vi.fn()} />)
    expect(await screen.findByRole('button', { name: 'Tableros' })).toBeInTheDocument()
    expect(document.documentElement.lang).toBe('es')
    await userEvent.click(screen.getByRole('button', { name: 'Menú de la cuenta' }))
    expect(screen.getByRole('menuitem', { name: 'Cerrar sesión (user)' })).toBeInTheDocument()
    unmount()

    // Before the session answers, the last language is already there.
    vi.mocked(getSession).mockReturnValue(new Promise(() => {}))
    render(<AppShell remote />)
    expect(screen.getByRole('button', { name: 'Tableros' })).toBeInTheDocument()
  })

  it('changes at once when you save another language', async () => {
    signInAs('user')
    render(<AppShell remote />)
    await openAccountMenu()
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Profile' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save in Spanish' }))

    expect(screen.getByRole('button', { name: 'Tableros' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Boards' })).not.toBeInTheDocument()
  })
})
