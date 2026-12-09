/**
 * All monetary amounts in Royal System are stored as integer Piasters (القرش)
 * to eliminate IEEE 754 floating-point rounding drift.
 * 1 EGP (ج.م) = 100 Piasters.
 */

export function toPiasters(egpAmount: number | string): number {
  const num = typeof egpAmount === 'string' ? parseFloat(egpAmount) : egpAmount;
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromPiasters(piasters: number): number {
  if (!Number.isFinite(piasters)) return 0;
  return piasters / 100;
}

export function formatEgp(piasters: number, withUnit = true): string {
  const egp = (piasters || 0) / 100;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: piasters % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(egp);
  return withUnit ? `${formatted} ج.م` : formatted;
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat('en-US').format(n || 0);
}

/**
 * Weighted average unit cost (المتوسط المرجح) in Piasters.
 */
export function calcWeightedAverageCost(
  existingQty: number,
  existingCostPiasters: number,
  addedQty: number,
  addedCostPiasters: number
): number {
  const safeExistingQty = Math.max(0, existingQty);
  if (addedQty <= 0) return existingCostPiasters;
  const totalQty = safeExistingQty + addedQty;
  if (totalQty <= 0) return addedCostPiasters;
  const totalValue = safeExistingQty * existingCostPiasters + addedQty * addedCostPiasters;
  return Math.round(totalValue / totalQty);
}
