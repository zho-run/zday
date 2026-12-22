import { useState } from "react";
import type { Day } from "#core/day.ts";
import type { LocalDb } from "#foundation/client/local-db.ts";
import { useLocalDb } from "#foundation/client/rows.ts";
import { shellKind } from "#foundation/client/shell-kind.ts";
import { Problem } from "./Problem.tsx";

/** 点了下载到真正开始之间，地址不能收回。 */
const KEEP_ADDRESS_MS = 60_000;

export function ExportCard({ today }: { today: Day }) {
  const db = useLocalDb();
  const [hasFailed, setHasFailed] = useState(false);
  const kind = shellKind();
  const download = async () => {
    setHasFailed(false);
    try {
      saveFile(`zday-${today}.json`, await packRows(db));
    } catch (error) {
      console.error("没导出成：", error);
      setHasFailed(true);
    }
  };

  return (
    <section className="ds-card settings-card">
      <h2 className="ds-text-h2">导出</h2>
      {kind === "android" || kind === "ios" ? (
        <p className="settings-status">请在电脑上导出。</p>
      ) : (
        <>
          <p className="settings-status">把这台设备上的记录存成一个文件，自己留一份。</p>
          <button type="button" className="ds-btn" onClick={() => void download()}>
            导出全部数据
          </button>
        </>
      )}
      {hasFailed && <Problem>没导出成，再试一次</Problem>}
    </section>
  );
}

/** 直接拿库里存的原样，不过校验：这个版本看不懂的行也得带走。 */
async function packRows(db: LocalDb): Promise<string> {
  const tables: Record<string, unknown[]> = {};
  for (const { table, row } of await db.rows.toArray()) {
    const rows = tables[table] ?? [];
    rows.push(row);
    tables[table] = rows;
  }
  return JSON.stringify({ exportedAt: new Date().toISOString(), tables });
}

function saveFile(name: string, content: string): void {
  const address = URL.createObjectURL(new Blob([content], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = address;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(address), KEEP_ADDRESS_MS);
}
