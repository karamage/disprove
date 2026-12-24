/** Splits a discount over the items of a cart, in proportion to their price. */
export function allocateDiscount(prices: number[], discount: number): number[] {
  const total = prices.reduce((sum, p) => sum + p, 0);
  return prices.map((price) => {
    const share = Math.floor((price * discount) / total);
    return Math.max(0, price - share);
  });
}

/** The same, minus two bugs: a cart worth nothing, and the yen lost to rounding. */
export function allocateDiscountFixed(prices: number[], discount: number): number[] {
  const total = prices.reduce((sum, p) => sum + p, 0);
  if (total === 0) return [...prices];

  const effective = Math.min(discount, total);
  const shares = prices.map((price, index) => {
    const exact = (price * effective) / total;
    return { index, yen: Math.floor(exact), rest: exact - Math.floor(exact) };
  });
  let left = effective - shares.reduce((sum, s) => sum + s.yen, 0);
  for (const share of shares.toSorted((a, b) => b.rest - a.rest)) {
    if (left <= 0) break;
    share.yen += 1;
    left -= 1;
  }
  return prices.map((price, i) => price - shares[i]!.yen);
}
