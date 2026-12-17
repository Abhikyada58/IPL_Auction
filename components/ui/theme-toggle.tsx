import { OriginButton } from './origin-button'
﻿import { useState } from 'react'
import { flushSync } from 'react-dom'

export function ThemeToggle() {
  const root = document.documentElement
  const [dark, setDark] = useState(root.dataset.theme === 'dark')

  function toggle() {
    if (root.hasAttribute('data-theme-wave')) return
    const next = dark ? 'light' : 'dark'
    const apply = () => {
      root.dataset.theme = next
      flushSync(() => setDark(next === 'dark'))
      try { localStorage.setItem('ipl-theme', next) } catch { /* Private browsing */ }
    }
    if (!document.startViewTransition || root.dataset.cvTransition ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) {
      apply()
      return
    }
    root.dataset.themeWave = next
    const transition = document.startViewTransition(apply)
    transition.finished.finally(() => { delete root.dataset.themeWave })
  }

  return <OriginButton type="button" className="theme-toggle" onClick={toggle}
    aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}>
    <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {dark ? <>
        <circle cx="12" cy="12" r="4"/>
        <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>
      </> : <path d="M21 13a9 9 0 1 1-10-10 7 7 0 0 0 10 10Z"/>}
    </svg>
  </OriginButton>
}
