export function sparklinePath(values: number[], width: number, height: number, pad = 2): { points: string; last: { x: number; y: number } } | null {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const xStep = (width - 2 * pad) / (values.length - 1);
  const y = (v: number) => (max === min ? height / 2 : pad + (height - 2 * pad) * (1 - (v - min) / (max - min)));
  const coords = values.map((v, i) => ({ x: Math.round((pad + i * xStep) * 100) / 100, y: Math.round(y(v) * 100) / 100 }));
  return { points: coords.map((c) => `${c.x},${c.y}`).join(" "), last: coords[coords.length - 1] };
}
