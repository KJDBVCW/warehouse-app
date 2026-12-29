export function calculateCost({ opening, materials, labor, overhead, closing, quantity }) {
  const incurred = materials + labor + overhead;
  const available = opening + incurred;
  if (closing > available) return null;
  const finished = available - closing;
  return { incurred, available, closing, finished, unitCost: finished / quantity };
}
