/** 页面回到前台时叫一声。一次回来可能连着叫几声（几个事件各叫各的），听的一方要自己受得住。 */
export function onResume(listener: () => void): () => void {
  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") listener();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pageshow", listener);
  window.addEventListener("focus", listener);
  return () => {
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pageshow", listener);
    window.removeEventListener("focus", listener);
  };
}
