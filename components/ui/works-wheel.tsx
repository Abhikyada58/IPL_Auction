import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import './works-wheel.css'

type Item = {
  code: string
  title: string
  color: string
  status: string
  available: boolean
}

type Props = {
  items: readonly Item[]
  selected?: string
  disabled?: boolean
  onSelect: (code: string) => void
}

const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max))

export function WorksWheel({ items, selected, disabled, onSelect }: Props) {
  const label = useId()
  const stage = useRef<HTMLDivElement>(null)
  const drag = useRef<number | null>(null)
  const [turn, setTurn] = useState(() => items.findIndex(item => item.code === selected) + 1)
  const index = Math.max(0, turn - 1)
  const front = items[index]

  function move(step: number) {
    setTurn(current => clamp(current + step, items.length))
  }

  useEffect(() => {
    const element = stage.current
    if (!element) return
    let last = -Infinity
    function roll(event: WheelEvent) {
      if (document.activeElement !== element || event.ctrlKey || !event.deltaY) return
      event.preventDefault()
      if (event.timeStamp - last < 165) return
      last = event.timeStamp
      setTurn(current => clamp(current + Math.sign(event.deltaY), items.length))
    }
    element.addEventListener('wheel', roll, { passive: false })
    return () => element.removeEventListener('wheel', roll)
  }, [items.length])

  if (!front) return null

  return <section className="works-wheel" aria-labelledby={label}>
    <div className="works-wheel-layout">
      <div className="works-wheel-preview">
        <div
          className="works-wheel-stage"
          ref={stage}
          tabIndex={0}
          aria-label="Franchise wheel. Use arrow keys to browse."
          onKeyDown={event => {
            if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(event.key)) {
              event.preventDefault()
              move(event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1)
            }
          }}
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0) return
            drag.current = event.clientY
            event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerMove={event => {
            if (drag.current === null || Math.abs(drag.current - event.clientY) < 44) return
            move(Math.sign(drag.current - event.clientY))
            drag.current = event.clientY
          }}
          onLostPointerCapture={() => { drag.current = null }}
        >
          <div className="works-wheel-drum" data-open={turn > 0} aria-hidden="true">
            {items.map((item, i) => {
              const distance = i - index
              const angle = distance * 40
              const bow = 1 - Math.cos(angle * Math.PI / 180)
              return <div key={item.code} className="works-wheel-card"
                data-culled={turn > 0 && Math.abs(distance) > 1}
                style={{
                  '--team': item.color,
                  '--ring-angle': `${i * 360 / items.length}deg`,
                  '--drum-angle': `${angle}deg`,
                  '--bow': bow,
                  zIndex: items.length - Math.abs(distance)
                } as CSSProperties}>
                <div className="works-wheel-crest"><span>{item.code}</span></div>
              </div>
            })}
          </div>
          {!turn && <span className="works-wheel-ring-label" aria-hidden="true">IPL</span>}
        </div>
        <div className="works-wheel-arrows">
          <button type="button" aria-label="Previous franchise" disabled={turn === 0} onClick={() => move(-1)}>↑</button>
          <button type="button" aria-label="Next franchise" disabled={turn === items.length} onClick={() => move(1)}>↓</button>
        </div>
      </div>
      <div className="works-wheel-info">
        <h3 id={label}>Select franchise</h3>
        <div aria-live="polite" aria-atomic="true" className="works-wheel-current">
          <strong>{front.title}</strong>
          <span>{front.status}</span>
        </div>
        <button type="button" className="primary" disabled={disabled || !front.available || front.code === selected}
          onClick={() => { setTurn(index + 1); onSelect(front.code) }}>
          {front.code === selected ? `${front.code} selected` : `Select ${front.code}`}
        </button>
        <div className="works-wheel-index" aria-label="Browse franchises">
          {items.map((item, i) => <button type="button" key={item.code} aria-pressed={i === index}
            aria-label={`Preview ${item.title}`} onClick={() => setTurn(i + 1)}>{item.code}</button>)}
        </div>
      </div>
    </div>
  </section>
}
