export function GradeButton({
  tone,
  label,
  when,
  n,
  onClick,
}: {
  tone: 'again' | 'hard' | 'good' | 'easy';
  label: string;
  /** When the card comes back. */
  when: string | undefined;
  n: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={tone}
      onClick={onClick}
    >
      <b>{label}</b>
      <small>{when ?? '—'}</small>
      <span className="n">{n}</span>
    </button>
  );
}
