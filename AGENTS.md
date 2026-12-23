# zday — 协作入口

默认用简体中文写文档、提交信息和回复。

## 先读

- [`docs/architecture.md`](docs/architecture.md)：分层、词表、护栏，以及从旧版搬来了什么。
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
- **测试要说得出它拦的是哪个具体错误**；测试里不许真的等。
- **改表结构、同步协议、备份格式之前先问用户。**
- 不提交密钥、数据库、备份、`.env`。提交信息和 PR 不写 AI 署名，提交邮箱只用 GitHub 匿名邮箱（`.githooks/commit-msg` 会拦）。

## 验证命令

- 改的时候：`pnpm typecheck`、`pnpm vitest run <路径>`
- **收工、合并、推送前一律 `pnpm gate`**，它是唯一的全量门禁，不要逐条列检查代替它。
- 路线图改过之后：`pnpm check:roadmap`
- 动过 `apps/desktop/`：再跑 `pnpm check:desktop`（要装 Rust；门禁里只查配置文件）
