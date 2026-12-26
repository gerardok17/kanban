import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { UsersView } from '@/components/UsersView'
import { createUser, listUsers, updateUser, type User } from '@/lib/api'

vi.mock('@/lib/api', () => ({
  listUsers: vi.fn(),
  createUser: vi.fn(),
  updateUser: vi.fn(),
  deleteUser: vi.fn(),
}))

const owner: User = {
  id: 'user-owner',
  username: 'owner@example.com',
  email: 'owner@example.com',
  nickname: null,
  role: 'admin',
  language: 'en',
  created_at: null,
}
const friend: User = {
  id: 'user-friend',
  username: 'friend@example.com',
  email: 'friend@example.com',
  nickname: null,
  role: 'user',
  language: 'es',
  created_at: null,
}

describe('UsersView', () => {
  beforeEach(() => {
    vi.mocked(listUsers).mockResolvedValue([owner, friend])
  })

  const openEdit = async (email: string) =>
    userEvent.click(
      within(await screen.findByRole('table')).getByRole('button', { name: `Edit ${email}` }),
    )

  it('shows roles as text, with no control in the table', async () => {
    render(<UsersView remote />)
    expect(await screen.findByRole('cell', { name: 'Admin' })).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: 'User' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('edits a user, sending only what changed', async () => {
    vi.mocked(updateUser).mockResolvedValue([owner, { ...friend, nickname: 'Vetra' }])
    const onOwnNicknameChange = vi.fn()
    render(
      <UsersView remote currentEmail='owner@example.com' onOwnNicknameChange={onOwnNicknameChange} />,
    )
    await openEdit('friend@example.com')
    expect(screen.getByLabelText('Role')).toBeEnabled()
    await userEvent.type(screen.getByLabelText('Nickname'), 'Vetra')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(updateUser).toHaveBeenCalledWith('user-friend', { nickname: 'Vetra' })
    expect(await screen.findByRole('cell', { name: 'Vetra' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onOwnNicknameChange).not.toHaveBeenCalled()
  })

  it('shows each language, and changes only that', async () => {
    vi.mocked(updateUser).mockResolvedValue([owner, { ...friend, language: 'en' }])
    render(<UsersView remote />)
    expect(await screen.findByRole('cell', { name: 'English' })).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: 'Español' })).toBeInTheDocument()

    await openEdit('friend@example.com')
    await userEvent.selectOptions(screen.getByLabelText('Language'), 'English')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(updateUser).toHaveBeenCalledWith('user-friend', { language: 'en' })
    expect(await screen.findAllByRole('cell', { name: 'English' })).toHaveLength(2)
  })

  it('keeps the owner an admin, and reports your own new nickname', async () => {
    vi.mocked(updateUser).mockResolvedValue([{ ...owner, nickname: 'Pathfinder' }, friend])
    const onOwnNicknameChange = vi.fn()
    render(
      <UsersView remote currentEmail='owner@example.com' onOwnNicknameChange={onOwnNicknameChange} />,
    )
    await openEdit('owner@example.com')
    expect(screen.getByLabelText('Role')).toBeDisabled()
    expect(screen.getByText('The owner is always an admin.')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Nickname'), 'Pathfinder')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('cell', { name: 'Pathfinder' })).toBeInTheDocument()
    expect(onOwnNicknameChange).toHaveBeenCalledWith('Pathfinder')
  })

  it('does not let another admin remove their own role', async () => {
    vi.mocked(listUsers).mockResolvedValue([owner, { ...friend, role: 'admin' }])
    render(<UsersView remote currentEmail='friend@example.com' />)
    await openEdit('friend@example.com')
    expect(screen.getByLabelText('Role')).toBeDisabled()
    expect(screen.getByText('You cannot remove your own admin role.')).toBeInTheDocument()
  })

  it('adds a user through the dialog', async () => {
    const added: User = { ...friend, id: 'user-new', username: 'new@example.com', email: 'new@example.com' }
    vi.mocked(createUser).mockResolvedValue([owner, friend, added])
    render(<UsersView remote />)
    await screen.findByRole('cell', { name: 'friend@example.com' })

    await userEvent.click(screen.getByRole('button', { name: 'Add user' }))
    await userEvent.type(screen.getByLabelText('Email'), 'new@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))

    expect(createUser).toHaveBeenCalledWith({
      email: 'new@example.com',
      nickname: '',
      role: 'user',
      language: 'en',
    })
    expect(await screen.findByRole('cell', { name: 'new@example.com' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  // Both layouts are in the DOM; CSS shows the list below 1024px, else the table.
  it('lists users by nickname, or email, with the same actions', async () => {
    vi.mocked(listUsers).mockResolvedValue([owner, { ...friend, nickname: 'Vetra' }])
    render(<UsersView remote />)
    const rows = within(await screen.findByRole('list', { name: 'Users' })).getAllByRole('listitem')

    expect(within(rows[0]).getAllByText('owner@example.com')).toHaveLength(1)
    expect(within(rows[0]).getByText('Admin')).toBeInTheDocument()
    expect(within(rows[0]).getByRole('button', { name: /^Delete/ })).toBeDisabled()

    expect(within(rows[1]).getByTitle('Español')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Vetra')).toBeInTheDocument()
    expect(within(rows[1]).getByText('friend@example.com')).toBeInTheDocument()
    expect(within(rows[1]).getByRole('button', { name: /^Delete/ })).toBeEnabled()
    await userEvent.click(within(rows[1]).getByRole('button', { name: /^Edit/ }))
    expect(screen.getByRole('dialog', { name: 'Edit user' })).toBeInTheDocument()
  })
})
