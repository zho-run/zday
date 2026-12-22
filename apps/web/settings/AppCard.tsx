import { useEffect, useState } from "react";
import { findNewerApp, type NewerApp, readAppCode } from "#foundation/client/app-update.ts";
import { shellKind } from "#foundation/client/shell-kind.ts";

/** 下完之后怎么装，两个平台不一样。 */
const AFTER_DOWNLOAD = {
  android: "下完以后，在通知栏点它安装。直接装就行，记录都还在。",
  ios: "下完以后，用 SideStore 打开它安装。记录都还在。",
};

export function AppCard() {
  const kind = shellKind();
  return kind === "android" || kind === "ios" ? <ThisPhone platform={kind} /> : null;
}

function ThisPhone({ platform }: { platform: "android" | "ios" }) {
  const [code, setCode] = useState<string | null>(null);
  const [newer, setNewer] = useState<NewerApp | null>(null);

  useEffect(() => {
    let isGone = false;
    const look = async () => {
      const current = await readAppCode();
      if (isGone) return;
      setCode(current);
      const found = await findNewerApp(platform, current);
      if (!isGone) setNewer(found);
    };
    look().catch((error: unknown) => console.warn("没读到版本：", error));
    return () => {
      isGone = true;
    };
  }, [platform]);

  if (!code) return null;
  return (
    <section className="ds-card settings-card">
      <h2 className="ds-text-h2">这台手机</h2>
      <p className="settings-status">版本 {/^\d{8}$/.test(code) ? code : "开发版"}</p>
      {newer && (
        <>
          <p className="settings-status">有新版 {newer.code}</p>
          <a
            className="ds-btn ds-btn--primary app-download"
            href={newer.url}
            target="_blank"
            rel="noreferrer"
          >
            下载新版
          </a>
          <p className="settings-status">{AFTER_DOWNLOAD[platform]}</p>
        </>
      )}
    </section>
  );
}
