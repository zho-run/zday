# zday — 协作入口

默认用简体中文写文档、提交信息和回复。

## 先读

- [`docs/architecture.md`](docs/architecture.md)：分层、词表、护栏，以及从旧版搬来了什么。
- [`docs/decisions.md`](docs/decisions.md)：定过的大事和理由。想推翻哪条先问用户。
- `docs_local/ROADMAP.md`：正在做什么、下一步做什么。**只在本机，不进 Git**（里面有使用数据，仓库以后可能公开）。

## 定位

- 自用的每日记录：时间、例行、随手存、做完的事，加上每天的材料。数据在自己的设备和服务器上，断网能用，联网自动同步。
- 是 [TimeData](https://github.com/zho-run/TimeData) 的新版。功能从零写，地基逐件审过才搬。
- **不做**：多用户、协作、插件市场，以及任何「以后可能有用」的功能。

## 规矩

- **默认不搬、不加。** 新功能动工前先写立项卡（见 [`features/README.md`](features/README.md)）。
- **一个东西只有一个名字**，界面、代码、数据表都用同一个，词表在 `docs/architecture.md`。
- **函数名写「对什么做什么」**，不用 `handle`、`manager`、`helper`、`utils`，不带实现细节和历史阶段。
- **分层没有例外清单。** 越层就改设计，不加豁免。
- **测试要说得出它拦的是哪个具体错误**；测试里不许真的等。不许靠删测试、放宽检查来变绿；真该删的，先说清同一件事哪里还测着。
- **根目录不放新东西。** 配置进 `config/`，部署进 `deploy/`，脚本进 `scripts/`，日志和临时数据进 `.local/`。
- **审查按单人自用的尺度。** 多用户并发、令牌被暴力猜、全表扫描这类不当问题报；丢数据、同步对不上、密钥外泄照最高标准查。
- **改表结构、同步协议、备份格式之前先问用户。**
- 不提交密钥、数据库、备份、`.env`。

## 提交与并行

- 提交信息和 PR 不写 AI 署名，提交邮箱只用 GitHub 匿名邮箱（`.githooks/commit-msg` 会拦）。
- **用户没要求就不推送。** 推 `main` 会发布新镜像，服务器点一下更新就换上了。
- **并行开工只用固定的 3 个工作目录** `.worktrees/slot-1` 到 `slot-3`，不为每个任务新建。领用、合回、收工照 `.claude/skills/worktree-windows/SKILL.md`（只在本机）；缺哪个目录就按它的说明建。不共用主目录的 `node_modules`，否则测的是主目录的代码。
- 合回 `main` 用 `git cherry-pick`，历史保持一条线，不用 merge。做完就让出工作目录、删掉分支。
- 多个代理同时改时，按不重叠的文件分。`registry/`、`core/`、`foundation/`、`package.json` 只由主控改，`pnpm gate` 也由主控跑。

## 验证命令

- 改的时候：`pnpm typecheck`、`pnpm vitest run <路径>`
- **收工、合并、推送前一律 `pnpm gate`**，它是唯一的全量门禁，不要逐条列检查代替它。
- **看退出码，不看截断的输出。** 检查命令不接 `| tail` 这类管道，接了失败也显示成功；要留日志就写进 `.local/`。
- 路线图改过之后：`pnpm check:roadmap`
- 动过 `apps/desktop/`：再跑 `pnpm check:desktop`（要装 Rust；门禁里只查配置文件）
