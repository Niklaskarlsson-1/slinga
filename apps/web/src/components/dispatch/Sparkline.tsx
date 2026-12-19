/** En liten linje som visar hur ett värde förändrats, t.ex. hur kostnaden sjönk under optimeringen. */
export function Sparkline({ values, className, label }: { values: number[]; className?: string; label: string }) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * 100},${36 - ((v - min) / span) * 32}`).join(' ');
  const drop = max > 0 ? Math.round(((values[0] - values.at(-1)!) / values[0]) * 100) : 0;
  return (
    <figure className={className}>
      <svg viewBox="0 0 100 38" preserveAspectRatio="none" className="h-full w-full" role="img" aria-label={`${label}: ${drop} % lägre än första lösningen`}>
        <polyline points={points} fill="none" stroke="var(--color-info)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
    </figure>
  );
}
