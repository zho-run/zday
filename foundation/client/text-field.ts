const TEXT_FIELD = [
  "textarea",
  "[contenteditable]:not([contenteditable='false'])",
  "input:not([type='button'], [type='submit'], [type='reset'], [type='checkbox'], [type='radio'], [type='range'], [type='color'], [type='file'])",
].join(", ");

/** 是不是能打字的框。 */
export function isTextField(element: Element | null): element is HTMLElement {
  return element instanceof HTMLElement && element.matches(TEXT_FIELD);
}
