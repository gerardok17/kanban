'use client'

import { useEffect, useRef, useState } from 'react'
import { Avatar } from '@/components/Avatar'
import { BoardsView } from '@/components/BoardsView'
import { DashboardView } from '@/components/DashboardView'
import { ProfileView } from '@/components/ProfileView'
import { SamAssistant } from '@/components/SamAssistant'
import { UsersView } from '@/components/UsersView'
import { LanguageProvider, TEXTS } from '@/i18n'
import { getSession, type Role } from '@/lib/api'
import { lastLanguage, rememberLanguage, type Language } from '@/lib/languages'
import { urlForView, viewFromSearch, type View } from '@/lib/pageUrl'
import { displayName } from '@/lib/people'

const logo = './mission-board-logo.png'

type AppShellProps = {
  onLogout?: () => void
  remote?: boolean
}

export const AppShell = ({ onLogout, remote = false }: AppShellProps) => {
  // Rendered only in the browser (AuthGate mounts it), so the URL is available.
  const [requestedView, setRequestedView] = useState<View>(() =>
    viewFromSearch(window.location.search),
  )
  const [email, setEmail] = useState('')
  const [nickname, setNickname] = useState<string | null>(null)
  const [pictureUrl, setPictureUrl] = useState<string | null>(null)
  const [role, setRole] = useState<Role | null>(null)
  const [language, setLanguage] = useState<Language>(lastLanguage)
  const t = TEXTS[language]
  const [sessionChecked, setSessionChecked] = useState(false)
  // A board picked on the Profile page, opened when the Boards view mounts.
  const [boardToOpen, setBoardToOpen] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!remote) {
      return
    }
    getSession()
      .then((session) => {
        setEmail(session.email ?? session.username)
        setNickname(session.nickname)
        setPictureUrl(session.pictureUrl)
        setRole(session.role)
        setLanguage(session.language)
      })
      .catch((requestError: { status?: number }) => {
        // Expired: back to the sign-in page, which returns here afterwards.
        if (requestError.status === 401) {
          onLogout?.()
        }
      })
      .finally(() => setSessionChecked(true))
  }, [remote, onLogout])

  useEffect(() => rememberLanguage(language), [language])

  // User administration is for admins only (the API enforces it too). The demo
  // mode has no session and keeps showing the page, as before.
  const isAdmin = !remote || role === 'admin'
  const name = email ? displayName(email, nickname) : ''

  // Users is for admins; anyone else gets the boards, once the role is known.
  const view =
    requestedView === 'users' && !isAdmin && sessionChecked
      ? 'boards'
      : requestedView

  // Each page is a step in the browser's history, so Back returns to it.
  const openView = (next: View, boardId: string | null = null) => {
    if (next !== view) {
      window.history.pushState(null, '', urlForView(next))
    }
    setBoardToOpen(boardId)
    setRequestedView(next)
    setMenuOpen(false)
  }

  useEffect(() => {
    const onPopState = () => {
      setBoardToOpen(null)
      setRequestedView(viewFromSearch(window.location.search))
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  // Close the account menu on an outside click or Escape.
  useEffect(() => {
    if (!menuOpen) {
      return
    }
    const onPointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  return (
    <LanguageProvider language={language}>
      <div className='relative h-screen overflow-hidden'>
        <nav className='absolute inset-x-0 top-0 z-50 border-b border-[var(--card-border-light)] bg-[var(--card-dark)] shadow-[0_4px_20px_rgba(0,0,0,0.16)] backdrop-blur'>
          <div className='mx-auto flex h-20 w-[95vw] max-w-[1500px] items-center justify-between'>
            <button
              type='button'
              onClick={() => openView('home')}
              className='admin-banner-logo-link'
              aria-label={t.nav.home}
            >
              <img src={logo} alt={t.nav.logo} className='logo' />
            </button>
            <div className='admin-banner-nav'>
              <button
                type='button'
                onClick={() => openView('boards')}
                className={`admin-banner-link ${view === 'boards' ? 'active' : ''}`}
              >
                {t.nav.boards}
              </button>
              <div className='admin-banner-usermenu' ref={menuRef}>
                <button
                  type='button'
                  onClick={() => setMenuOpen((open) => !open)}
                  className={`admin-banner-usermenu-trigger ${
                    view === 'users' || view === 'profile' || menuOpen
                      ? 'active'
                      : ''
                  }`}
                  aria-haspopup='menu'
                  aria-expanded={menuOpen}
                  aria-label={t.nav.accountMenu}
                >
                  {/* Your photo (or initials) once the session is known; the
                      people icon in the demo, which has no session. */}
                  {name ? (
                    <Avatar
                      name={name}
                      pictureUrl={pictureUrl}
                      className='h-8 w-8 text-xs'
                    />
                  ) : (
                    <svg
                      width='22'
                      height='22'
                      viewBox='0 0 24 24'
                      fill='none'
                      stroke='currentColor'
                      strokeWidth='2'
                      strokeLinecap='round'
                      strokeLinejoin='round'
                      aria-hidden='true'
                    >
                      <path d='M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' />
                      <circle cx='9' cy='7' r='4' />
                      <path d='M22 21v-2a4 4 0 0 0-3-3.87' />
                      <path d='M16 3.13a4 4 0 0 1 0 7.75' />
                    </svg>
                  )}
                </button>
                {menuOpen ? (
                  <div className='admin-banner-usermenu-dropdown' role='menu'>
                    {isAdmin ? (
                      <button
                        type='button'
                        role='menuitem'
                        className='admin-banner-usermenu-item'
                        onClick={() => openView('users')}
                      >
                        {t.nav.users}
                      </button>
                    ) : null}
                    <button
                      type='button'
                      role='menuitem'
                      className='admin-banner-usermenu-item'
                      onClick={() => openView('profile')}
                    >
                      {t.nav.profile}
                    </button>
                    {onLogout ? (
                      <button
                        type='button'
                        role='menuitem'
                        className='admin-banner-usermenu-item'
                        onClick={() => {
                          setMenuOpen(false)
                          onLogout()
                        }}
                      >
                        {t.nav.logOut(name)}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </nav>

        <div className='h-full overflow-y-auto pt-20 [scrollbar-gutter:stable]'>
          {view === 'home' ? (
            <main className='mx-auto max-w-[1500px] px-6 pb-16 pt-10'>
              <DashboardView onLogout={onLogout} remote={remote} />
            </main>
          ) : null}

          {view === 'users' && isAdmin ? (
            <main className='mx-auto max-w-[1500px] px-6 pb-16 pt-10'>
              <UsersView
                remote={remote}
                currentEmail={email}
                onOwnChange={(user) => {
                  setNickname(user.nickname)
                  setLanguage(user.language)
                }}
              />
            </main>
          ) : null}

          {view === 'profile' ? (
            <main className='mx-auto max-w-[1500px] px-6 pb-16 pt-10'>
              <ProfileView
                remote={remote}
                onOpenBoard={(boardId) => openView('boards', boardId)}
                onSaved={(profile) => {
                  setNickname(profile.nickname)
                  setLanguage(profile.language)
                }}
              />
            </main>
          ) : null}

          {view === 'boards' ? (
            <BoardsView
              onLogout={onLogout}
              remote={remote}
              initialBoardId={boardToOpen}
            />
          ) : null}
        </div>

        <SamAssistant remote={remote} />
      </div>
    </LanguageProvider>
  )
}
