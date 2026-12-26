export const NICKNAME_MAX_LENGTH = 32

// How the app names a person: their nickname once they set one, otherwise the
// part of their email before the @ (the full email shows on hover).
export const displayName = (email: string, nickname?: string | null) =>
  nickname || email.split('@')[0]

// "GS" for "gerry.solorio", "P" for "Pathfinder": up to two letters for an
// avatar without a photo.
export const initials = (name: string) => {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  return words
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase()
}
