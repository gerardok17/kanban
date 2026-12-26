import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { UserDialog } from '@/components/UserDialog'
import type { User } from '@/lib/api'

const friend: User = {
  id: 'user-friend',
  username: 'friend@example.com',
  email: 'friend@example.com',
  nickname: 'Ryder',
  role: 'user',
  language: 'es',
  created_at: null,
}

describe('UserDialog', () => {
  it('adds a user with a nickname and the chosen role', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const onClose = vi.fn()
    render(<UserDialog onSave={onSave} onClose={onClose} />)

    expect(screen.getByLabelText('Role')).toHaveValue('user')
    await userEvent.type(screen.getByLabelText('Email'), 'new@example.com')
    await userEvent.type(screen.getByLabelText('Nickname'), '  Vetra ')
    expect(screen.getByLabelText('Language')).toHaveValue('en')
    await userEvent.selectOptions(screen.getByLabelText('Role'), 'admin')
    await userEvent.selectOptions(screen.getByLabelText('Language'), 'Español')
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))

    expect(onSave).toHaveBeenCalledWith({ email: 'new@example.com', nickname: 'Vetra', role: 'admin', language: 'es' })
    expect(onClose).toHaveBeenCalled()
  })

  it('stays open and explains a duplicate email', async () => {
    const onSave = vi.fn().mockRejectedValue({ status: 409 })
    const onClose = vi.fn()
    render(<UserDialog onSave={onSave} onClose={onClose} />)

    await userEvent.type(screen.getByLabelText('Email'), 'taken@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('That email already exists.')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('stays open when the backdrop is clicked', async () => {
    const onClose = vi.fn()
    render(<UserDialog onSave={vi.fn()} onClose={onClose} />)
    await userEvent.click(screen.getByRole('dialog').parentElement as HTMLElement)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes with Escape, even after focus has left the dialog', async () => {
    const onClose = vi.fn()
    render(<UserDialog onSave={vi.fn()} onClose={onClose} />)
    act(() => (document.activeElement as HTMLElement | null)?.blur())

    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalled()
  })

  it('closes from the X and from Cancel', async () => {
    const onClose = vi.fn()
    render(<UserDialog onSave={vi.fn()} onClose={onClose} />)
    await userEvent.click(screen.getByRole('button', { name: 'Close dialog' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('edits the nickname, role, and language, with the email fixed', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const onClose = vi.fn()
    render(<UserDialog user={friend} onSave={onSave} onClose={onClose} />)

    expect(screen.getByRole('dialog', { name: 'Edit user' })).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveValue('friend@example.com')
    expect(screen.getByLabelText('Email')).toBeDisabled()
    const save = screen.getByRole('button', { name: 'Save' })
    expect(save).toBeDisabled()

    await userEvent.clear(screen.getByLabelText('Nickname'))
    await userEvent.selectOptions(screen.getByLabelText('Role'), 'admin')
    expect(screen.getByLabelText('Language')).toHaveValue('es')
    await userEvent.selectOptions(screen.getByLabelText('Language'), 'English')
    await userEvent.click(save)

    expect(onSave).toHaveBeenCalledWith({ email: 'friend@example.com', nickname: '', role: 'admin', language: 'en' })
    expect(onClose).toHaveBeenCalled()
  })

  it('locks the role and says why', () => {
    render(
      <UserDialog user={friend} roleLockedReason='Locked here.' onSave={vi.fn()} onClose={vi.fn()} />,
    )
    expect(screen.getByLabelText('Role')).toBeDisabled()
    expect(screen.getByText('Locked here.')).toBeInTheDocument()
    expect(screen.getByLabelText('Nickname')).toBeEnabled()
  })

  it('stays open when an edit cannot be saved', async () => {
    const onClose = vi.fn()
    render(<UserDialog user={friend} onSave={vi.fn().mockRejectedValue(new Error('nope'))} onClose={onClose} />)
    await userEvent.type(screen.getByLabelText('Nickname'), '!')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to save that user.')
    expect(onClose).not.toHaveBeenCalled()
  })
})
