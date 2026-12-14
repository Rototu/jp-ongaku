import { interval } from '../../components/bits';

export function GradeButton({
  tone,
  label,
  days,
  n,
  onClick,
  disabled,
  className,
}: {
  tone: 'again' | 'hard' | 'good' | 'easy';
  label: string;
  days: number | undefined;
  n: number;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`${tone}${className ? ` ${className}` : ''}`}
      onClick={onClick}
      disabled={disabled}
    >
      <b>{label}</b>
      <small>{days === undefined ? '—' : interval(days)}</small>
      <span className="n">{n}</span>
    </button>
  );
}
