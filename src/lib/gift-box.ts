// Scentoria sells its decants in these three sizes.
const DECANT_SIZE = /(?:^|[^\d.])(5|10|15)(?:\.0+)?\s*ml\b/i;

export function qualifiesForGiftBox(lines: { size: string; quantity: number }[]) {
  let bottles = 0;
  let decantSize: string | undefined;

  for (const line of lines) {
    const size = DECANT_SIZE.exec(line.size)?.[1];
    if (!size || line.quantity <= 0) continue;
    if (decantSize && size !== decantSize) return false;
    decantSize = size;
    bottles += line.quantity;
  }

  return bottles === 2 || bottles === 3;
}
