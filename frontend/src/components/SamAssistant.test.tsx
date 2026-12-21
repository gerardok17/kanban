import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SamAssistant } from '@/components/SamAssistant'

describe('SamAssistant', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('opens a panel where SAM types, then says it is coming soon', () => {
    vi.useFakeTimers()
    render(<SamAssistant remote={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open SAM' }))

    const panel = screen.getByRole('dialog', { name: 'SAM' })
    expect(panel).toHaveTextContent('Your mission assistant')
    expect(screen.getByRole('status', { name: 'SAM is typing' })).toBeInTheDocument()
    expect(screen.queryByText('SAM is coming soon.')).not.toBeInTheDocument()

    act(() => vi.advanceTimersByTime(900))
    expect(screen.getByText('SAM is coming soon.')).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'SAM is typing' })).not.toBeInTheDocument()
    // The chat box shows where the conversation will be, but is off for now.
    expect(screen.getByRole('textbox', { name: 'Message SAM' })).toBeDisabled()
  })

  it('skips the typing dots when less motion is asked for', async () => {
    const matchMedia = window.matchMedia
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia
    try {
      render(<SamAssistant remote={false} />)
      await userEvent.click(screen.getByRole('button', { name: 'Open SAM' }))
      expect(screen.getByText('SAM is coming soon.')).toBeInTheDocument()
    } finally {
      window.matchMedia = matchMedia
    }
  })

  it('closes with the X, with Escape, and with its own button', async () => {
    render(<SamAssistant remote={false} />)
    const toggle = screen.getByRole('button', { name: 'Open SAM' })

    await userEvent.click(toggle)
    await userEvent.click(screen.getAllByRole('button', { name: 'Close SAM' })[0])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await userEvent.click(toggle)
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(toggle)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('loads the avatar from the API when signed in, and from the dev folder in the demo', () => {
    const { unmount } = render(<SamAssistant remote />)
    expect(screen.getByTestId('sam-avatar')).toHaveAttribute('src', '/api/sam/avatar/happy')
    unmount()

    render(<SamAssistant remote={false} />)
    expect(screen.getByTestId('sam-avatar')).toHaveAttribute('src', '/dev-sam-avatar/sam-happy-1024.webp')
  })

  it('shows the generic icon in a demo without the dev avatar', () => {
    render(<SamAssistant remote={false} />)
    fireEvent.error(screen.getByTestId('sam-avatar'))
    expect(screen.getByTestId('sam-generic-icon')).toBeInTheDocument()
  })

  it('falls back to the generic icon when the avatar does not load', () => {
    render(<SamAssistant remote />)
    fireEvent.error(screen.getByTestId('sam-avatar'))
    expect(screen.queryByTestId('sam-avatar')).not.toBeInTheDocument()
    expect(screen.getByTestId('sam-generic-icon')).toBeInTheDocument()
  })
})
