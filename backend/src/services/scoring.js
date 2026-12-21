const clamp = (n) => Math.min(1, Math.max(0, n));

/** Suitability score, 0 to 100 (SRS 11.3). */
export function suitability(rider, orderKg, weights) {
  const factors = {
    eta: clamp(1 - rider.etaMin / 30),
    workload: clamp(1 - rider.activeJobs / rider.maxJobs),
    capacity: clamp(1 - (rider.loadKg + orderKg) / rider.capacityKg),
    fairness: clamp(rider.idleMin / 60),
  };
  const sum = Object.keys(factors).reduce((s, k) => s + weights[k] * factors[k], 0);
  return Math.round(sum * 10000) / 100;
}
