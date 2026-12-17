import { OriginButton } from './components/ui/origin-button'
﻿import { useState } from 'react'
import { Modal, Toast } from './confirm-action'
import './room-invite.css'

export function inviteUrl(code: string) {
  const url = new URL('/', window.location.origin)
  url.searchParams.set('room', code)
  return url.href
}

export function RoomCreated({code, close}: {code: string; close: () => void}) {
  const url = inviteUrl(code)
  const [feedback, setFeedback] = useState({message: '', error: false})

  async function copy(kind: 'code' | 'link') {
    try {
      await navigator.clipboard.writeText(kind === 'code' ? code : url)
      setFeedback({message: kind === 'code' ? 'Room code copied.' : 'Invite link copied.', error: false})
    } catch {
      setFeedback({message: 'Clipboard unavailable. Select the ' + kind + ' and copy it manually.', error: true})
    }
  }

  async function share() {
    if (!navigator.share) return copy('link')
    try {
      await navigator.share({title: 'IPL Auction', text: 'Join my auction with code ' + code, url})
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) await copy('link')
    }
  }

  return <Modal title="Room Created Successfully!" close={close}>
    <div className="invite-celebration" aria-hidden="true">
      {Array.from({length: 18}, (_, i) => <i key={i} style={{left: (i*37)%100+'%', animationDelay: i%5*75+'ms'}}/>)}
      <svg viewBox="0 0 48 48" width="52" height="52"><path d="M13 24L21 32L36 16" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"/></svg>
    </div>
    <p>Invite your friends to join your auction.</p>
    {(['code','link'] as const).map(kind => <div className="invite-field" key={kind}>
      <label htmlFor={'invite-'+kind}>{kind === 'code' ? 'Room code' : 'Shareable link'}</label>
      <input id={'invite-'+kind} readOnly value={kind === 'code' ? code : url} onFocus={e=>e.currentTarget.select()}/>
      <OriginButton onClick={()=>copy(kind)}>Copy {kind === 'code' ? 'Code' : 'Link'}</OriginButton>
    </div>)}
    <OriginButton className="invite-share" onClick={share}>Share Room</OriginButton>
    {feedback.message && <Toast {...feedback} dismiss={()=>setFeedback({message:'',error:false})}/>}
  </Modal>
}
