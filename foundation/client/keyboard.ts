/**
 * 手机外壳里的软键盘。网页里不用这些，浏览器自己会让位。
 * 外壳里整页不滚、只有中间那一段滚（见 shell.css），所以挡住了要滚的是那一段。
 */
import { isTextField } from "./text-field.ts";

/** 滚出来后离键盘留一点缝。 */
const GAP_PX = 12;

const ignore = () => undefined;

export async function watchKeyboard(kind: "android" | "ios"): Promise<void> {
  // 不能把 Keyboard 返回出去或 await 它：插件对象会被当成 Promise 去调它的 then
  const { Keyboard } = await import("@capacitor/keyboard");
  const root = document.documentElement;
  // 键盘没出来时页面有多高。有的系统会把页面缩矮给键盘让位，不记下来就会让两次、滚过头
  let fullHeight = window.innerHeight;
  let isUp = false;
  document.addEventListener("focusin", () => {
    if (!isUp) fullHeight = window.innerHeight;
  });

  const show = ({ keyboardHeight }: { keyboardHeight: number }) => {
    isUp = true;
    root.style.setProperty("--keyboard-height", `${keyboardHeight}px`);
    const viewport = window.visualViewport;
    const uncovered = Math.min(
      fullHeight - keyboardHeight,
      viewport ? viewport.offsetTop + viewport.height : Number.POSITIVE_INFINITY,
    );
    scrollAboveKeyboard(uncovered);
  };
  const hide = () => {
    isUp = false;
    root.style.removeProperty("--keyboard-height");
    // iPhone 为露出输入框会把整页顶上去，收起后不一定自己回来
    window.scrollTo(0, 0);
  };

  // 插件没装进这个外壳时，这几个返回的是被拒绝的 Promise
  if (kind === "ios") void Keyboard.setScroll({ isDisabled: true }).catch(ignore);
  void Keyboard.addListener("keyboardWillShow", show).catch(ignore);
  // 有的安卓在弹出前页面还没排好版，弹完再补一次；已经露出来的不会再滚
  void Keyboard.addListener("keyboardDidShow", show).catch(ignore);
  void Keyboard.addListener("keyboardWillHide", hide).catch(ignore);
}

/** 正在输入的框被挡住时，只滚差的那一段。 */
function scrollAboveKeyboard(uncovered: number): void {
  const field = document.activeElement;
  if (!isTextField(field)) return;
  const hidden = field.getBoundingClientRect().bottom + GAP_PX - uncovered;
  if (hidden <= 0) return;
  for (let parent = field.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) {
      parent.scrollTop += hidden;
      return;
    }
  }
}
