import React from 'react'

// The one date box for the whole app. The browser's own date box lets a year run past four digits (07/24/414241); this one keeps the
// last good date when a fifth digit is typed, so a year can never pass 9999. A guard test keeps every date box in the app on this one.

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>

const yearOf = (value: string): string => value.split('-')[0] ?? ''

const DateInput = React.forwardRef<HTMLInputElement, Props>(function DateInput({ onChange, max, ...rest }, ref): React.JSX.Element {
  return (
    <input
      {...rest}
      ref={ref}
      type="date"
      max={max ?? '9999-12-31'}
      onChange={e => { if (yearOf(e.target.value).length <= 4) onChange?.(e) }}
    />
  )
})

export default DateInput
