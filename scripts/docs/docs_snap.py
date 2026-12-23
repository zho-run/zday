"""docs_snap.py —— 过程文档目录的本地快照安全网（live-roadmap 6.0）。

用法：python <脚本路径>/docs_snap.py [过程文档目录]    # 默认 docs_local

挂在路线图门禁链首：目标目录里没有 .git 就地 init（**不配 remote**，纯本地
安全网），之后 add -A、有暂存变更才 commit。任何失败都不阻塞门禁（恒 exit 0）。

解决的是路线 A（过程文档不入 git）的结构性缺口：ROADMAP 被整文件 Write
覆盖后无从恢复，而并发协议（rules.md §8）恰恰把整文件 Write 列为红线——
红线靠纪律守，快照是纪律漏掉时的兜底。被覆盖内容用
`git -C <目录> log -p` 捞。

**路线 B 项目不要挂它**：过程文档已在主仓 git 里，再 init 一个嵌套仓会让
主仓把它当 gitlink（子模块指针）收进索引，属净损害。装不装见 SKILL.md
落点「`docs_snap.py` 挂不挂」。

恒 exit 0 是有意的，不是漏了错误处理：安全网失效应当让人晚点发现，
而不是把整条门禁链堵死——门禁挡的是路线图本身的违规，不是快照的死活。
"""
import subprocess
import sys
from pathlib import Path


def git(root: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True)


def main(argv: list[str]) -> int:
    root = Path(argv[1]) if len(argv) > 1 else Path("docs_local")
    if not root.is_dir():
        return 0
    try:
        if not (root / ".git").exists():
            git(root, "init")
            git(root, "config", "core.autocrlf", "false")
        git(root, "add", "-A")
        # diff --cached --quiet：有暂存变更时 exit 1（含无 HEAD 的首拍场景）
        if git(root, "diff", "--cached", "--quiet").returncode != 0:
            git(root, "commit", "-m", "snap")
    except Exception:
        pass  # 快照是安全网，任何异常都不挡门禁
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
