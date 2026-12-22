import { isTextField } from "../text-field.ts";

const RELOADED_AT_KEY = "zday-reloaded-at";
const MIN_GAP_MS = 60_000;

/** 自己重新载入页面来自救。一分钟最多一次，不然救不好就一直转圈。返回载没载。 */
export function reloadOncePerMinute(): boolean {
  // 丢了没存的字比卡住更糟
  const field = document.activeElement;
  if (isTextField(field) && ("value" in field ? field.value : field.textContent) !== "") return false;
  try {
    if (Date.now() - Number(sessionStorage.getItem(RELOADED_AT_KEY)) < MIN_GAP_MS) return false;
    sessionStorage.setItem(RELOADED_AT_KEY, String(Date.now()));
  } catch {
    // 记不下就保证不了只载一次
    return false;
  }
  location.reload();
  return true;
}
