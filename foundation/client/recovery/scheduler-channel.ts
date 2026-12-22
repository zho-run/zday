/**
 * React 排队干活走的那条消息通道什么时候换。
 *
 * iPhone 在后台时系统会回收网络进程，页面里所有 MessagePort 跟着永久哑掉，React 从不换通道：
 * 点得开弹层，却切不了页、数据写进去画面不动。所以 index.html 里的脚本抢在 React 之前装上
 * setImmediate，让它走一条我们换得掉的通道；脚本只管怎么投递，换不换在这里。
 */
import { onResume } from "./on-resume.ts";

/** index.html 挂在 window.zdaySchedulerChannel 上的东西，改一头要改两头。 */
export interface SchedulerChannel {
  /** 有东西排进队了。 */
  onSchedule: (() => void) | null;
  /** 通道送到了一声。 */
  onDeliver: (() => void) | null;
  /** 换一条新通道，队里有东西就再叫一声。 */
  rotate(): void;
  /** 不等通道，现在就把排着的做掉。 */
  drain(): void;
  queued(): number;
  /** 系统回收时会把监听摘掉，这是最快看得出它死了的办法。 */
  portDead(): boolean;
}

declare global {
  interface Window {
    zdaySchedulerChannel?: SchedulerChannel;
  }
}

/** 正常一声 1 毫秒内就到。主线程忙时定时器一样到不了，不会误判。 */
export const FALLBACK_MS = 50;

/**
 * confirmed：刚送到过，不挂任何定时器。suspect：回前台后还没证明自己，挂一个兜底。
 * degraded：兜底到点没送到，换了新通道；送到之前每次排队都另挂一个定时器托着。
 */
type Trust = "confirmed" | "suspect" | "degraded";

export function keepSchedulerChannelAlive(channel: SchedulerChannel | undefined) {
  // 脚本没装上：React 走它自己的路，这里什么都不做
  if (!channel) return { kick: () => undefined, stop: () => undefined };
  let trust: Trust = "suspect";
  let fallback: ReturnType<typeof setTimeout> | undefined;
  let backup: ReturnType<typeof setTimeout> | undefined;

  /** 不再信这条通道：换掉，并把积着的直接做掉。 */
  const kick = () => {
    trust = "degraded";
    channel.rotate();
    channel.drain();
  };
  const armFallback = () => {
    fallback ??= setTimeout(() => {
      fallback = undefined;
      if (channel.queued() > 0) kick();
    }, FALLBACK_MS);
  };
  const armBackup = () => {
    backup ??= setTimeout(() => {
      backup = undefined;
      channel.drain();
    }, 0);
  };
  const guard = () => {
    if (trust === "suspect") armFallback();
    else if (trust === "degraded") armBackup();
  };

  channel.onSchedule = guard;
  channel.onDeliver = () => {
    trust = "confirmed";
    clearTimeout(fallback);
    fallback = undefined;
  };
  const stopListening = onResume(() => {
    if (channel.portDead()) {
      channel.rotate();
      trust = "suspect";
    } else if (trust === "confirmed") {
      trust = "suspect";
    } else if (trust === "degraded") {
      channel.rotate();
    }
    if (channel.queued() > 0) guard();
  });

  return {
    kick,
    stop: () => {
      stopListening();
      clearTimeout(fallback);
      clearTimeout(backup);
      channel.onSchedule = null;
      channel.onDeliver = null;
    },
  };
}
