import './room-invite.css'

export function inviteUrl(code: string) {
  const url = new URL('/', window.location.origin)
  url.searchParams.set('room', code)
  return url.href
}
