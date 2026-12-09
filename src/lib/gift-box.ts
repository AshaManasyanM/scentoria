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
    .flatMap(([sizeMl, bottles]) => {
      // Replace a triple and its leftover single with two pairs.
      const remainder = bottles % 3;
      const pairs = remainder === 1 ? 2 : remainder === 2 ? 1 : 0;
      const triples = (bottles - pairs * 2) / 3;
      const groups = [];
      if (pairs > 0) groups.push({ sizeMl, boxes: pairs, bottlesPerBox: 2 });
      if (triples > 0) groups.push({ sizeMl, boxes: triples, bottlesPerBox: 3 });
      return groups;
    });
}
