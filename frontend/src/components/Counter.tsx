import clsx from 'clsx'

type CounterProps = { length: number; max: number }

// "12/64" under a field with a length limit; red once over it.
export const Counter = ({ length, max }: CounterProps) => (
  <span
    className={clsx(
      'text-xs tabular-nums',
      length > max ? 'font-semibold text-[var(--accent-red)]' : 'text-black/40',
    )}
  >
    {length}/{max}
  </span>
)
