// Retry only missing observations. Never replay a write, a submit, a denied
// capability, an inference abstention or an origin/transport exception.
export async function stableObservation<T>(
  read: () => Promise<T | null>,
  ready: () => Promise<boolean>,
) {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt && !(await ready())) return null;
    const first = await read();
    if (first == null) continue;
    const second = await read();
    if (second == null) continue;
    // A different nonempty observation could belong to a replaced form.
    return unchanged(first, second) ? second : null;
  }
  return null;
}

export function unchanged<T>(a: T, b: T) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Only normalize presentation. Preserve the original strings for the DOM
// identity checks, and never shorten a label the policy rejects for length.
export function modelLabel(label: string) {
  if (label.length > 200) return label;
  return label
    .normalize("NFKC")
    .replace(/\u00AD/g, "")
    .replace(/\u200B/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
