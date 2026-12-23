const splitWords = (text) =>
  text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const singularOf = (word) => (word.endsWith("ies") ? `${word.slice(0, -3)}y` : word.replace(/s$/, ""));

/** 名字按词比对，单复数视为同一个；所以 queueMicrotask、clipboard 不会误伤。 */
export function findName(text, names) {
  const words = splitWords(text).map(singularOf);
  return names.find((name) => {
    const wanted = splitWords(name).map(singularOf);
    return words.some((_, start) => wanted.every((word, offset) => words[start + offset] === word));
  });
}
