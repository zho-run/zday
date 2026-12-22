FROM node:22-slim AS base
WORKDIR /app
# CI：pnpm 要重建 node_modules 时直接动手，不停下来等人确认
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=true
RUN corepack enable

# 依赖先按锁文件下载好，只改代码时这一层不用重来
FROM base AS source
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
# prepare 是给开发机装提交钩子用的，镜像里没有 git
RUN npm pkg delete scripts.prepare

FROM source AS web
RUN pnpm install --offline --frozen-lockfile
# 网页上显示的版本号从这里来
ARG GIT_SHA=""
RUN GIT_SHA="$GIT_SHA" pnpm build

# 只装服务器跑起来要用的依赖；better-sqlite3 的原生模块在这里装好
FROM source AS deps
RUN pnpm install --offline --frozen-lockfile --prod --filter zday

# 服务器直接跑 TypeScript，不编译
FROM node:22-slim
LABEL org.opencontainers.image.source=https://github.com/HaiouZh/zday
WORKDIR /app
ENV NODE_ENV=production ZDAY_DB=/app/data/zday.db PORT=3020
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY core ./core
COPY foundation ./foundation
COPY features ./features
COPY registry ./registry
COPY apps/server ./apps/server
COPY apps/shared ./apps/shared
COPY --from=web /app/apps/web/dist ./apps/web/dist
RUN mkdir data && chown node:node data
ARG GIT_SHA=""
ENV GIT_SHA=$GIT_SHA
# node 这个用户的编号是 1000，宿主机上的数据目录要归它
USER node
EXPOSE 3020
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/server/main.ts"]
