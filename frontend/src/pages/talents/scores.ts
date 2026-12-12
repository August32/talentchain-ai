export function validScores(scores?: Record<string, number> | null) {
  return Object.entries(scores ?? {}).filter(([, v]) => Number.isFinite(v) && v >= 0 && v <= 100);
}

export function computeAvgRadar(scores?: Record<string, number> | null) {
  const values = validScores(scores);
  if (values.length !== 6) return null;
  return Math.round(values.reduce((sum, [, value]) => sum + value, 0) / values.length);
}

export function alignScores(sets: Array<Record<string, number> | null>) {
  const maps = sets.map(scores => new Map(validScores(scores)));
  const dimensions = [...new Set(maps.flatMap(scores => [...scores.keys()]))];
  const rows = dimensions.map(name => {
    const values = maps.map(scores => scores.get(name) ?? null);
    const known = values.filter(v => v !== null);
    const difference = known.length === sets.length ? Math.max(...known) - Math.min(...known) : null;
    return {name, values, difference};
  });
  const complete = maps.map(scores => dimensions.length === 6 && scores.size === 6);
  return {dimensions, rows, complete};
}

export function canCompare(count: number) {
  return count === 2 || count === 3;
}
