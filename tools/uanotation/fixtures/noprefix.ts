export function build(symbol: string, range: number): number {
  let count: number = 0;
  const items: string[] = [symbol];
  for (const item of items) count += item.length;
  return count + range;
}
