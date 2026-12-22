import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";

const KEEP_KEY = "zday-shell-check";

/** 临时的空壳页：只用来试 iPhone 上新旧两个 App 能不能并存、续签后数据在不在。随手存做好后换掉。 */
function ShellCheck() {
  const [kept, setKept] = useState(() => localStorage.getItem(KEEP_KEY) ?? "");
  return (
    <main>
      <h1>zday 空壳</h1>
      <p>构建编号：{import.meta.env.VITE_BUILD_ID ?? "本机"}</p>
      <label>
        随便写点什么，续签后回来看还在不在：
        <input
          value={kept}
          onChange={(event) => {
            setKept(event.target.value);
            localStorage.setItem(KEEP_KEY, event.target.value);
          }}
        />
      </label>
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("页面缺少 #root");
createRoot(root).render(
  <StrictMode>
    <ShellCheck />
  </StrictMode>,
);
