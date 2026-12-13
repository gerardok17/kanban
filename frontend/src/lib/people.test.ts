import { displayName, initials } from '@/lib/people'

describe('people', () => {
  it('names someone by nickname, else by the start of their email', () => {
    expect(displayName('gerry.solorio@example.com', 'Pathfinder')).toBe('Pathfinder')
    expect(displayName('gerry.solorio@example.com', null)).toBe('gerry.solorio')
    expect(displayName('gerry.solorio@example.com', '')).toBe('gerry.solorio')
    expect(displayName(null, 'Ghost')).toBe('a deleted user')
  })

  it('takes up to two initials', () => {
    expect(initials('gerry.solorio')).toBe('GS')
    expect(initials('Pathfinder')).toBe('P')
    expect(initials('Scott Ryder Junior')).toBe('SR')
    expect(initials('Ángel_ñandú')).toBe('ÁÑ')
  })
})
