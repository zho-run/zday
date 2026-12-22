import { type FormEvent, useState } from "react";
import { readConnection, writeConnection } from "#foundation/client/connection.ts";
import { Problem } from "./Problem.tsx";

export function ConnectionCard() {
  const [saved] = useState(readConnection);
  const [baseUrl, setBaseUrl] = useState(saved.baseUrl);
  const [token, setToken] = useState(saved.token);
  const [hasSaveFailed, setHasSaveFailed] = useState(false);
  const save = (event: FormEvent) => {
    event.preventDefault();
    try {
      writeConnection({ baseUrl, token });
      setHasSaveFailed(false);
    } catch (error) {
      console.error("连接没存下：", error);
      setHasSaveFailed(true);
    }
  };
  return (
    <form className="ds-card settings-card" onSubmit={save}>
      <h2 className="ds-text-h2">连接</h2>
      <label className="settings-field">
        服务器地址
        <input
          className="ds-input"
          type="url"
          placeholder="空着就是打开这个网页的地方"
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
      {hasSaveFailed && <Problem>没存下，浏览器不让这个网页存东西</Problem>}
    </form>
  );
}
