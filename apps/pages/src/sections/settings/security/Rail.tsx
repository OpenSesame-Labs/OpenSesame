/** Where a person is in an enrollment. */
export function Rail({ steps, now }: { steps: string[]; now: number }) {
  return (
    <ol className="steps" aria-label="Enrollment steps">
      {steps.map((label, i) => (
        <li
          key={label}
          className={
            i < now
              ? "steps__seg is-done"
              : i === now
                ? "steps__seg is-now"
                : "steps__seg"
          }
        >
          <span className="steps__bar" />
          <span className="steps__label">
            {i + 1} · {label}
          </span>
        </li>
      ))}
    </ol>
  );
}
