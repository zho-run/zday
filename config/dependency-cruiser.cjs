// 分层：apps → registry → features → foundation → core。例外清单为空，不许加。
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "core-只依赖自己",
      severity: "error",
      from: { path: "^core/" },
      to: { path: "^(foundation|features|registry|apps)/" },
    },
    {
      name: "foundation-不认识上层",
      severity: "error",
      from: { path: "^foundation/" },
      to: { path: "^(features|registry|apps)/" },
    },
    {
      name: "features-不认识上层",
      severity: "error",
      from: { path: "^features/" },
      to: { path: "^(registry|apps)/" },
    },
    {
      name: "功能之间互不引用",
      severity: "error",
      from: { path: "^features/([^/]+)/" },
      to: { path: "^features/([^/]+)/", pathNot: "^features/$1/" },
    },
    {
      name: "只有-registry-能引用功能",
      severity: "error",
      from: { path: "^(core|foundation|apps)/" },
      to: { path: "^features/" },
    },
    {
      name: "网页端不引服务器",
      severity: "error",
      from: {
        path: "^(foundation/client|features/[^/]+/client|registry/client|apps/web)",
        pathNot: "\\.test\\.tsx?$",
      },
      to: { path: "^(foundation/server|features/[^/]+/server|registry/server|apps/server)" },
    },
    {
      name: "服务器不引网页端",
      severity: "error",
      from: {
        path: "^(foundation/server|features/[^/]+/server|registry/server|apps/server)",
        pathNot: "\\.test\\.tsx?$",
      },
      to: { path: "^(foundation/client|features/[^/]+/client|registry/client|apps/web)" },
    },
    {
      name: "声明里不引两端代码",
      severity: "error",
      from: { path: "^(core/|features/[^/]+/define\\.ts|registry/define\\.ts)" },
      to: { path: "^(foundation|features/[^/]+/(client|server))/" },
    },
    {
      name: "两端共用的外壳代码不引两端代码",
      severity: "error",
      from: { path: "^apps/shared/" },
      to: { path: "^(foundation|features|registry|apps/(web|server))/" },
    },
    {
      name: "测试工具只给测试用",
      severity: "error",
      from: {
        path: "^(core|foundation|features|registry|apps)/",
        pathNot: "(\\.test\\.tsx?$|^foundation/testing/)",
      },
      to: { path: "^foundation/testing/" },
    },
    {
      // migrate 认识每一张表，切换满一个月后整个删掉：谁引用它都会跟着坏
      name: "谁都不许引用-migrate",
      severity: "error",
      from: { path: "^(core|foundation|features|registry|apps)/" },
      to: { path: "^migrate/" },
    },
    { name: "不许循环引用", severity: "error", from: {}, to: { circular: true } },
    { name: "引用必须找得到", severity: "error", from: {}, to: { couldNotResolve: true } },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "^apps/web/dist/" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "config/tsconfig.tests.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      extensions: [".ts", ".tsx", ".mjs", ".js", ".json", ".css"],
      conditionNames: ["import", "node", "default"],
    },
  },
};
