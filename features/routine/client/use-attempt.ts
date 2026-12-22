import { useState } from "react";

/** 写本机库可能失败（多半是空间满了）。失败要说出来，不能看着像点了没反应。 */
export function useAttempt() {
  const [problem, setProblem] = useState<string | null>(null);
  const attempt = async (write: () => Promise<unknown>): Promise<boolean> => {
    setProblem(null);
    try {
      await write();
      return true;
    } catch (error) {
      console.error("没记上：", error);
      setProblem("没记上，再试一次");
      return false;
    }
  };
  return { problem, attempt };
}
