import { startTransition, useEffect, useRef, useState } from "react";
import { onResume } from "./on-resume.ts";
import { reloadOncePerMinute } from "./reload-once.ts";

/** React 给 transition 的防饿死保护也在 5 秒量级，过了还没落地只可能是真停了。 */
export const PROBE_TIMEOUT_MS = 5_000;
export const KICK_GRACE_MS = 1_000;

/**
 * 换通道的策略失灵时的最后一道：每次回前台发一个探针，没落地就先换通道补一拍，还不行才重新载入。
 * 正常的平台永远走不到第二步。
 */
export function SchedulerWatchdog({ kick }: { kick: () => void }) {
  const [probe, setProbe] = useState(0);
  // 必须在渲染时记：提交卡住时 effect 根本不跑，写进 effect 就永远判成停了
  const landed = useRef(0);
  landed.current = probe;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopListening = onResume(() => {
      // 探针还挂着时又来的恢复事件不理：重新计时会把自救一直往后推
      if (timer !== undefined) return;
      const expected = landed.current + 1;
      // 只有走调度器的更新会停，直接 setState 走的是另一条路，探不出来
      startTransition(() => setProbe(expected));
      timer = setTimeout(() => {
        if (landed.current >= expected) {
          timer = undefined;
          return;
        }
        kick();
        timer = setTimeout(() => {
          timer = undefined;
          // 此刻才看在不在前台：中途切走了就别在背后重载
          if (landed.current < expected && document.visibilityState === "visible") reloadOncePerMinute();
        }, KICK_GRACE_MS);
      }, PROBE_TIMEOUT_MS);
    });
    return () => {
      clearTimeout(timer);
      stopListening();
    };
  }, [kick]);

  return null;
}
