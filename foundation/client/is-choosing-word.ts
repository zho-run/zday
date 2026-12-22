import type { KeyboardEvent } from "react";

/**
 * 这个回车是不是在输入法里选词。Safari 先报「选完了」再报回车，
 * 只看 isComposing 会漏，所以也看 229：输入法处理过的按键都是这个号。
 */
export function isChoosingWord(event: KeyboardEvent): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}
