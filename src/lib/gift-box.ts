// Scentoria sells its decants in these three sizes.
const DECANT_SIZE = /(?:^|[^\d.])(5|10|15)(?:\.0+)?\s*ml\b/i;

export function giftBoxSizeGroups(lines: { size: string; variantTitle?: string; quantity: number }[]) {
  const bottlesBySize = new Map<number, number>();

  for (const line of lines) {
    const size = DECANT_SIZE.exec(line.size)?.[1] ?? DECANT_SIZE.exec(line.variantTitle ?? "")?.[1];
    if (!size || line.quantity <= 0) continue;
    const sizeMl = Number(size);
    bottlesBySize.set(sizeMl, (bottlesBySize.get(sizeMl) ?? 0) + line.quantity);
  }

  return [...bottlesBySize]
    .filter(([, bottles]) => bottles >= 2)
    .sort(([firstSize], [secondSize]) => firstSize - secondSize)
    .map(([sizeMl, bottles]) => ({ sizeMl, boxes: Math.floor(bottles / 2) }));
}
