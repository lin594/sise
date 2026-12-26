/**
 * Older rooms could store an ordinary exposed Peng as Chi. Normalize only
 * complete public groups. Concealed kans and special cards have separate rules.
 */
export function normalizeExposedGroupKinds(
  cards: readonly { color: string; type: string }[],
  sizes: readonly number[],
  kinds: readonly string[],
): string[] {
  const result = [...kinds];
  let start = 0;
  sizes.forEach((size, index) => {
    if (!Number.isInteger(size) || size <= 0) return;
    const group = cards.slice(start, start + size);
    start += size;
    if (size !== 3 || group.length !== size || (result[index] && result[index] !== "chi")) return;
    const head = group[0];
    if (head.color === "gold" || head.type === "jiang") return;
    if (group.every(card => card.color === head.color && card.type === head.type)) {
      while (result.length < index) result.push("");
      result[index] = "peng";
    }
  });
  return result;
}
