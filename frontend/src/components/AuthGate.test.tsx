import { render, screen, within } from '@testing-library/react'
import { AuthGate } from '@/components/AuthGate'

// jsdom serves the page on port 3000, so the login runs in demo mode.
describe('AuthGate sign-in page', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('explains the invite-only access and who built it', () => {
    render(<AuthGate />)
    expect(
      screen.getByRole('heading', { name: 'Ready for your next mission?' }),
    ).toBeInTheDocument()
    expect(screen.getByText(/invite-only/)).toBeInTheDocument()
    expect(screen.getByText(/Your password stays with Google/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Enter demo' })).toBeInTheDocument()

    const credit = screen.getByText('Built by Gerardo Solorio with SAM').parentElement as HTMLElement
    const contact = within(credit).getByRole('link')
    expect(contact).toHaveAttribute('href', `mailto:${contact.textContent}`)
  })

  it('says when a Google account has no access yet, then clears it from the URL', () => {
    window.history.replaceState(null, '', '/?auth_error=not_allowed')
    render(<AuthGate />)
    expect(
      screen.getByText("This Google account doesn't have access yet. Ask an admin to add it."),
    ).toBeInTheDocument()
    expect(window.location.search).toBe('')
  })

  it("uses this browser's last language, else the browser's own", () => {
    const language = vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('es-MX')
    const { unmount } = render(<AuthGate />)
    expect(screen.getByRole('heading', { name: '¿Vamos por la próxima misión?' })).toBeInTheDocument()
    unmount()

    window.localStorage.setItem('mission-board-language', 'en')
    render(<AuthGate />)
    expect(screen.getByRole('heading', { name: 'Ready for your next mission?' })).toBeInTheDocument()
    language.mockRestore()
  })
})
