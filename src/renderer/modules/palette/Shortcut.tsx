import { Fragment } from 'react'

export function Shortcut({ binding }: { binding?: string }) {
  if (!binding) return null
  return (
    <kbd className="shortcut">
      {binding.split('+').map((key, index) => (
        <Fragment key={key}>{index > 0 && '+'}<span>{key}</span></Fragment>
      ))}
    </kbd>
  )
}
