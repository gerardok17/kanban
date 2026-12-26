import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ProfileView } from '@/components/ProfileView'
import { getProfile, updateProfile, type Profile } from '@/lib/api'

vi.mock('@/lib/api', () => ({ getProfile: vi.fn(), updateProfile: vi.fn() }))

const profile = (overrides: Partial<Profile> = {}): Profile => ({
  email: 'gerry@example.com',
  nickname: null,
  pictureUrl: 'https://lh3.googleusercontent.com/a/gerry',
  role: 'user',
  language: 'en',
  boards: [
    { id: 'b-1', title: 'Hyperion', position: 0, isOwner: true, ownerEmail: 'gerry@example.com', ownerNickname: null },
    { id: 'b-2', title: 'Nexus', position: 0, isOwner: false, ownerEmail: 'tann@example.com', ownerNickname: 'Tann' },
  ],
  ...overrides,
})

describe('ProfileView', () => {
  it('shows your photo, fixed email, role, and boards with your role on each', async () => {
    vi.mocked(getProfile).mockResolvedValue(profile())
    const onOpenBoard = vi.fn()
    const { container } = render(<ProfileView remote onOpenBoard={onOpenBoard} />)

    expect(await screen.findByDisplayValue('gerry@example.com')).toBeDisabled()
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://lh3.googleusercontent.com/a/gerry')
    expect(screen.getByText('User')).toBeInTheDocument()

    const rows = within(screen.getAllByRole('table')[0]).getAllByRole('row').slice(1)
    expect(rows.map((row) => row.textContent)).toEqual(['HyperionOwnerYou', 'NexusMemberTann'])
    expect(within(rows[1]).getByText('Tann')).toHaveAttribute('title', 'tann@example.com')

    await userEvent.click(screen.getByRole('button', { name: 'Nexus' }))
    expect(onOpenBoard).toHaveBeenCalledWith('b-2')
  })

  it('saves only a changed nickname, trimmed, and reports it', async () => {
    vi.mocked(getProfile).mockResolvedValue(profile())
    vi.mocked(updateProfile).mockResolvedValue(profile({ nickname: 'Pathfinder' }))
    const onSaved = vi.fn()
    render(<ProfileView remote onOpenBoard={vi.fn()} onSaved={onSaved} />)

    const save = await screen.findByRole('button', { name: 'Save' })
    const input = screen.getByLabelText(/^Nickname/)
    expect(save).toBeDisabled()
    await userEvent.type(input, '   ')
    expect(save).toBeDisabled()

    await userEvent.clear(input)
    await userEvent.type(input, '  Pathfinder ')
    expect(screen.getByText('13/32')).toBeInTheDocument()
    await userEvent.click(save)

    expect(updateProfile).toHaveBeenCalledWith({ nickname: 'Pathfinder' })
    expect(await screen.findByRole('status')).toHaveTextContent('Saved.')
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ nickname: 'Pathfinder' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Profile' })).toBeInTheDocument()
    expect(screen.getByText('Pathfinder', { selector: 'p' })).toBeInTheDocument()
    expect(save).toBeDisabled()
  })

  it('saves only a changed language, and reports it', async () => {
    vi.mocked(getProfile).mockResolvedValue(profile({ nickname: 'Pathfinder' }))
    vi.mocked(updateProfile).mockResolvedValue(profile({ nickname: 'Pathfinder', language: 'es' }))
    const onSaved = vi.fn()
    render(<ProfileView remote onOpenBoard={vi.fn()} onSaved={onSaved} />)

    const save = await screen.findByRole('button', { name: 'Save' })
    const select = screen.getByLabelText(/^Language/)
    expect(select).toHaveValue('en')
    await userEvent.selectOptions(select, 'Español')
    await userEvent.click(save)

    expect(updateProfile).toHaveBeenCalledWith({ language: 'es' })
    expect(await screen.findByRole('status')).toHaveTextContent('Saved.')
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ language: 'es' }))
    expect(select).toHaveValue('es')
    expect(save).toBeDisabled()
  })

  it('shows initials and a note when Google has sent no photo', async () => {
    vi.mocked(getProfile).mockResolvedValue(profile({ pictureUrl: null, nickname: 'Pathfinder Ryder' }))
    render(<ProfileView remote onOpenBoard={vi.fn()} />)

    expect(await screen.findByText('PR')).toBeInTheDocument()
    expect(screen.getByText(/Your Google photo shows here/)).toBeInTheDocument()
  })

  it('says so when the changes cannot be saved', async () => {
    vi.mocked(getProfile).mockResolvedValue(profile())
    vi.mocked(updateProfile).mockRejectedValue(new Error('nope'))
    render(<ProfileView remote onOpenBoard={vi.fn()} />)

    await userEvent.type(await screen.findByLabelText(/^Nickname/), 'Ryder')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to save your profile')
  })
})
