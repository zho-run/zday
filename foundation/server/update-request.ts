import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { type UpdateReport, updateReportSchema } from "#core/server-reports.ts";

// 容器自己换不了自己：这里只写触发文件、只读状态文件，拉镜像换容器由宿主机上的脚本做（deploy/updater/）

const LOG_TAIL_CHARS = 4000;
const NOT_INSTALLED_CODES = ["ENOENT", "ENOTDIR", "EACCES", "EPERM", "EROFS"];

/** 宿主机脚本写的 status.json。 */
const statusFileSchema = z.object({
  status: updateReportSchema.shape.status,
  finished_at: updateReportSchema.shape.finishedAt,
});

/** 请宿主机更新。没装更新器（目录没建，或写不进去）回 false。 */
export function requestUpdate(folder: string, runningSha: string | null): boolean {
  // 不自己建目录：装更新器的脚本才建它。自己建的话，触发文件会一直躺着没人理
  const temporary = join(folder, "update-request.tmp");
  try {
    writeFileSync(
      temporary,
      JSON.stringify({ requested_at: new Date().toISOString(), running_sha: runningSha }),
    );
    renameSync(temporary, join(folder, "update-request"));
    return true;
  } catch (error) {
    if (NOT_INSTALLED_CODES.includes((error as NodeJS.ErrnoException).code ?? "")) return false;
    throw error;
  }
}

export function readUpdateReport(folder: string): UpdateReport {
  const written = readStatusFile(join(folder, "status.json"));
  return {
    status: written?.status ?? "idle",
    finishedAt: written?.finished_at ?? null,
    logTail: readText(join(folder, "update.log")).slice(-LOG_TAIL_CHARS),
  };
}

/** 没有、只写了一半、内容是坏的，都当还没有状态。 */
function readStatusFile(path: string) {
  try {
    return statusFileSchema.parse(JSON.parse(readText(path)));
  } catch {
    return null;
  }
}

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}
