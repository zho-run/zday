// 从备份恢复：先停掉服务器，再跑 node apps/server/restore.ts <备份文件>
import { chooseBackupFolder, restoreBackup } from "#foundation/server/backup.ts";

const backupPath = process.argv[2];
if (!backupPath) {
  console.error("用法：node apps/server/restore.ts <备份文件>");
  process.exit(1);
}

const databasePath = process.env.ZDAY_DB ?? "./.local/zday.db";
try {
  const backupFolder = chooseBackupFolder(databasePath, process.env);
  const { savedAs, brokenAs } = await restoreBackup({ databasePath, backupPath, backupFolder });
  if (savedAs) console.log(`恢复前的库拍成了备份：${savedAs}（在 ${backupFolder}）`);
  if (brokenAs) console.log(`现在的库是坏的，读不了，改名留着了：${brokenAs}`);
  console.log(`恢复好了，库在 ${databasePath}。现在可以启动服务器，各台设备会自己把两边合并。`);
} catch (error) {
  console.error("没恢复成，现在的库没动：", error instanceof Error ? error.message : error);
  process.exit(1);
}
