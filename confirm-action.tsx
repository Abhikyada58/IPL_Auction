import { useRef } from 'react'

export function ConfirmAction({ label, message, disabled, onConfirm }: {
  label: string
  message?: string
  disabled: boolean
  onConfirm: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  return <>
    <button className="exit-room" type="button" disabled={disabled}
      onClick={() => message ? dialog.current?.showModal() : onConfirm()}>{label}</button>
    <dialog className="confirm-action" ref={dialog} aria-label={label}>
      <h2>{label}</h2>
      <p>{message}</p>
      <div className="controls">
        <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
        <button className="exit-room" type="button" disabled={disabled}
          onClick={() => { dialog.current?.close(); onConfirm() }}>{label}</button>
      </div>
    </dialog>
  </>
}
