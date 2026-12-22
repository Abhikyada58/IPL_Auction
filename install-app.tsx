import {useEffect, useState} from 'react'
import {OriginButton} from './components/ui/origin-button'

type InstallPrompt = Event & {
  prompt(): Promise<void>
  userChoice: Promise<{outcome:'accepted'|'dismissed'}>
}

let pending: InstallPrompt | undefined
let installed = matchMedia('(display-mode: standalone)').matches ||
  !!(navigator as Navigator & {standalone?:boolean}).standalone
const notify = () => window.dispatchEvent(new Event('ipl-install-change'))

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('/sw.js').catch(error => console.warn('Offline setup failed', error))
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault()
    pending = event as InstallPrompt
    notify()
  })
  window.addEventListener('appinstalled', () => {
    installed = true
    pending = undefined
    notify()
  })
}

export function InstallApp(){
  const [hidden, hide] = useState(installed)
  const [guide, showGuide] = useState(false)
  useEffect(() => {
    const update = () => { hide(installed); showGuide(false) }
    window.addEventListener('ipl-install-change', update)
    return () => window.removeEventListener('ipl-install-change', update)
  }, [])
  if (hidden || !window.isSecureContext || !('serviceWorker' in navigator)) return null
  async function install(){
    const prompt = pending
    if (!prompt) return showGuide(!guide)
    pending = undefined
    try {
      await prompt.prompt()
      if ((await prompt.userChoice).outcome === 'accepted') hide(true)
    } catch { showGuide(true) }
  }
  return <div style={{textAlign:'center',margin:'20px auto',maxWidth:'34rem'}}>
    <OriginButton type="button" onClick={install}>{guide?'Close instructions':'↓ Install app'}</OriginButton>
    {guide && <p role="status">On iPhone or iPad, open this page in Safari and choose Share → Add to Home Screen. In Chrome or Edge, open the browser menu and choose Install app or Add to Home screen if available.</p>}
  </div>
}
