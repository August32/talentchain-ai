type Scores = Record<string,number>;

export function abilityGaps(actual: Scores = {}, standard: Scores = {}) {
  const score = (v: number) => Number.isFinite(v) && v >= 0 && v <= 100 ? v : null;
  return [...new Set([...Object.keys(standard), ...Object.keys(actual)])].map(name => {
    const value = score(actual[name]);
    const target = score(standard[name]);
    const delta = value === null || target === null ? null : Number((value - target).toFixed(2));
    return {name, value, target, delta};
  });
}

export function skillEvidence(required: string[] = [], skills: string[] = []) {
  const owned = new Set(skills);
  return [...new Set(required)].map(skill => ({skill, matched: owned.has(skill)}));
}
