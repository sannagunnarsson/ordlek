/** "{name}s mening" + Max → "Max mening": Swedish names that end in s, x or z take no genitive s. */
export function fill(s: string, v: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}(s\b)?/g, (_, k: string, gen: string | undefined) => {
    const x = String(v[k] ?? '');
    return gen && !/[sxzSXZ]$/.test(x) ? x + gen : x;
  });
}
