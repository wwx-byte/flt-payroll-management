# 薪资管理系统 · 项目协作指南

## 从哪里改

- 正式应用使用 TanStack Start、React 和 TypeScript。页面路由在 `src/routes/`，页面和共享组件在 `src/ui/`。修改路由文件后通过构建更新 `src/route-tree.gen.ts`。
- 接口和数据校验定义在 `src/api/contract.ts`（oRPC + Zod）。修改接口时同步检查客户端调用、`src/server/` 中的处理逻辑和契约测试。
- Node 服务和 Python 导入工具共用 SQLite 台账。修改存储格式时同时检查 `src/server/store.ts` 和 `storage.py`。`server.py` 保留作旧版行为对照；`dist/` 包含演示版和导入工具共用的 Excel 资源。

## 开发与验证

- 用 fnm 读取 `.node-version`，使用 `package.json` 的 `packageManager` 指定的 pnpm 版本。从根目录运行 `pnpm install --frozen-lockfile`，再用 `pnpm dev` 启动。
- 普通源码文件用小写短横线命名，React 组件用 PascalCase。TanStack 路由文件遵循框架命名约定。
- `pnpm check` 运行 lint、格式和类型检查。集成测试会启动构建后的服务，先运行 `pnpm build`，再运行 `pnpm test`。Python 3.12 和浏览器测试环境的准备步骤见 [README](README.md#验证)。
- 涉及单文件打包或启动流程时，用 `pnpm build:sea` 构建，再用 `python3 scripts/check-sea.py` 验证独立程序。

## 台账与通知

- 测试使用临时目录和合成台账，可复用 `tests/server-fixture.mjs`。不要把真实工资数据、初始登录文件或 `.env` 密钥放进测试、日志或提交。
- 工资金额以整数分存储。修改台账读写时保留修订号冲突检查，工资条更正应追加新版本，保留历史版本。
- 钉钉推送测试使用模拟接口。员工确认页读取工资明细或写入确认记录前，都应核验当前钉钉身份与收件人的绑定。

## UI 规则

Avoid unnecessary secondary labels and descriptions. Let the layout do the explaining.
