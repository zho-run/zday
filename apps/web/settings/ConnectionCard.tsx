import { type FormEvent, useState } from "react";
import { readConnection, writeConnection } from "#foundation/client/connection.ts";
import { shellKind } from "#foundation/client/shell-kind.ts";
import { Problem } from "./Problem.tsx";

export function ConnectionCard() {
  const [saved] = useState(readConnection);
  const [baseUrl, setBaseUrl] = useState(saved.baseUrl);
  const [token, setToken] = useState(saved.token);
  const [problem, setProblem] = useState<string | null>(null);
  // 外壳里的页面不是从服务器上打开的，地址必须填；明文连接外壳也不让发
  const isInShell = shellKind() !== "web";
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (isInShell && !/^https:\/\/[^/\s]/i.test(baseUrl.trim())) {
      setProblem("服务器地址要填上，以 https:// 开头");
      return;
    }
    try {
      writeConnection({ baseUrl, token });
      setProblem(null);
    } catch (error) {
      console.error("连接没存下：", error);
      setProblem("没存下，浏览器不让这个网页存东西");
    }
  };
  return (
    <form className="ds-card settings-card" onSubmit={save} noValidate={isInShell}>
      <h2 className="ds-text-h2">连接</h2>
      <label className="settings-field">
        服务器地址
        <input
          className="ds-input"
          type="url"
          placeholder={isInShell ? "https://你的服务器地址" : "空着就是打开这个网页的地方"}
          required={isInShell}
          value={baseUrl}
          onChange={(event) => setBaseUrl(event.target.value)}
        />
      </label>
      <label className="settings-field">
        令牌
        <input
          className="ds-input"
          type="password"
          autoComplete="off"
          value={token}
          onChange={(event) => setToken(event.target.value)}
        />
      </label>
      <button type="submit" className="ds-btn ds-btn--primary">
        保存并连接
      </button>
      {problem && <Problem>{problem}</Problem>}
    </form>
  );
}
