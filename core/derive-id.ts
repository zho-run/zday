/** 由几段内容推出一个编号：两台设备做同一件事，得到同一行。长度固定，反复推也不会越来越长。 */
export function deriveId(...parts: readonly string[]): string {
  const text = JSON.stringify(parts);
  return [0, 1].map((seed) => hash53(text, seed).toString(16).padStart(14, "0")).join("");
}

/** cyrb53：不求保密，只求分得开。用它是因为浏览器自带的散列只有异步版，本机库的事务里等不了。 */
function hash53(text: string, seed: number): number {
  let high = 0xdeadbeef ^ seed;
  let low = 0x41c6ce57 ^ seed;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    high = Math.imul(high ^ code, 2654435761);
    low = Math.imul(low ^ code, 1597334677);
  }
  high = Math.imul(high ^ (high >>> 16), 2246822507) ^ Math.imul(low ^ (low >>> 13), 3266489909);
  low = Math.imul(low ^ (low >>> 16), 2246822507) ^ Math.imul(high ^ (high >>> 13), 3266489909);
  return 4294967296 * (2097151 & low) + (high >>> 0);
}
