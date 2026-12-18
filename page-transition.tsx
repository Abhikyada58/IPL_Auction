import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Routes, useLocation } from 'react-router-dom'
import { useReducedMotion } from 'framer-motion'
import { breakIce } from './account-ice'
import './page-transition.css'

// Decode before enabling motion so a missing file never interrupts navigation.
const artwork = '/ipl-trophy.png'

export function PageTransition({children}: {children: ReactNode}) {
  const destination = useLocation()
  const [shown, setShown] = useState(destination)
  const [visible, setVisible] = useState(false)
  const image = useRef<HTMLImageElement>(null)
  const decoded = useRef(false)
  const active = useRef<ReturnType<typeof document.startViewTransition> | null>(null)
  const reduced = useReducedMotion()

  useLayoutEffect(() => {
    const picture = image.current
    if (!picture) return
    let mounted = true
    const block = (event: Event) => {
      if (!active.current) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    document.addEventListener('click',block,true)
    document.addEventListener('submit',block,true)
    picture.decode().then(() => { decoded.current = mounted }).catch(() => {})
    return () => {
      mounted = false
      document.removeEventListener('click',block,true)
      document.removeEventListener('submit',block,true)
      active.current?.skipTransition()
      active.current = null
      delete document.documentElement.dataset.cvTransition
    }
  }, [])

  useLayoutEffect(() => {
    if (destination === shown) return
    // Let the live ice canvas animate over home without a frozen page snapshot.
    const closingAccount = destination.pathname === '/' &&
      (shown.pathname === '/login' || shown.pathname === '/signup')
    // Browser history can change again during a transition. Always keep the latest route.
    if (closingAccount || active.current || !decoded.current || reduced || !document.startViewTransition ||
        destination.pathname === shown.pathname || document.hidden) {
      if(active.current){
        active.current.skipTransition()
        active.current=null
        delete document.documentElement.dataset.cvTransition
        setVisible(false)
      }
      const panel = closingAccount && document.querySelector<HTMLElement>('.account-ice')
      if (panel && !document.hidden && !reduced) breakIce(panel)
      setShown(destination)
      return
    }
    const root = document.documentElement
    root.dataset.cvTransition = 'running'
    const transition = document.startViewTransition(() => {
      if (active.current !== transition) return
      flushSync(() => {
        setShown(destination)
        setVisible(true)
      })
      window.scrollTo({top: 0, behavior: 'instant'})
    })
    active.current = transition
    const finish = () => {
      if (active.current !== transition) return
      active.current = null
      delete root.dataset.cvTransition
      setVisible(false)
    }
    transition.finished.then(finish, finish)
  }, [destination, shown, reduced])

  return <>
    <Routes location={decoded.current && !reduced ? shown : destination}>{children}</Routes>
    <img ref={image} src={artwork} alt="" aria-hidden="true"
      className="cv-transition-trophy" hidden={!visible}/>
  </>
}
