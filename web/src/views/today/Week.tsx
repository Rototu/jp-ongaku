/** A lamp for each of the last seven days, today last, and the streak they add up to. */
export function Week({ days, streak }: { days: number[]; streak: number }) {
  return (
    <div className="td-week">
      <div className="ph-lamps" aria-hidden="true">
        {days.map((reviews, i) => (
          <i key={i} className={reviews > 0 ? 'on' : i === days.length - 1 ? 'next' : ''} />
        ))}
      </div>
      <b>
        {streak} day{streak === 1 ? '' : 's'}
      </b>
    </div>
  );
}
