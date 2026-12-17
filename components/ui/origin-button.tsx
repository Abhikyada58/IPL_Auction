import type { ComponentProps, PointerEvent } from 'react'
import { Link } from 'react-router-dom'
import './origin-button.css'

type OriginProps =
  | ({ as?: 'button' } & ComponentProps<'button'>)
  | ({ as: 'a' } & ComponentProps<'a'>)
  | ({ as: 'link' } & ComponentProps<typeof Link>)

// Start the circle at the entry point and cover even the farthest corner.
function setOrigin(event: PointerEvent<HTMLElement>) {
  const el = event.currentTarget
  const {left, top, width, height} = el.getBoundingClientRect()
  const x = event.clientX - left
  const y = event.clientY - top
  const radius = Math.hypot(Math.max(x,width-x), Math.max(y,height-y))
  el.style.setProperty('--origin-x', x + 'px')
  el.style.setProperty('--origin-y', y + 'px')
  el.style.setProperty('--origin-size', Math.ceil(2 * radius) + 'px')
}

export function OriginButton({as, className, ...props}: OriginProps) {
  const effect = {
    className: 'origin-button ' + (className ?? ''),
    onPointerEnter: setOrigin,
    onPointerDown: setOrigin,
  }
  if (as === 'link') return <Link {...props as ComponentProps<typeof Link>} {...effect}/>
  if (as === 'a') return <a {...props as ComponentProps<'a'>} {...effect}/>
  return <button {...props as ComponentProps<'button'>} {...effect}/>
}
