# 薪资管理系统

正式台账使用 TanStack Start、React、TypeScript、Lobe UI 和 StyleX。浏览器通过 TanStack Query 管理读取和保存，前后端通过 oRPC 的 HTTP 接口交换台账，Zod 校验薪资数据。服务使用 Node 内置的 SQLite 驱动，数据库位于项目内的 `data/payroll.sqlite3`。

## 开发和启动

在工程根目录执行。fnm 读取 `.node-version` 选择 Node 26，pnpm 使用 `package.json` 锁定的 12.x 版本。

```sh
fnm install
fnm use
npm install --global pnpm@12.16.1
pnpm install --frozen-lockfile
pnpm dev
```

已安装指定 pnpm 时可跳过全局安装。开发和生产服务均监听所有网卡，默认端口为 8765。局域网设备可通过服务器的内网 IP 访问，本机可访问 [127.0.0.1:8765](http://127.0.0.1:8765/)。运行生产构建时，先停止占用同一端口的开发服务，再执行：

```sh
pnpm build
pnpm start
```

生产服务可通过 `PORT` 更改端口。通过反向代理访问时，保留浏览器请求的 Host（含非默认端口），并由代理覆盖 `X-Forwarded-Proto` 为实际外部协议。正式服务和开发服务都从工程根目录定位数据库；隔离验证可显式设置 `PAYROLL_DATA_DIR`。切换服务后使用原管理员凭据重新登录。

## Linux 服务器单文件部署（Node SEA）

程序内含 Node、服务端模块和浏览器资源。服务器只需与发布二进制兼容的 Linux 系统。运行 `uname -m`：`x86_64` 选 `payroll-linux-amd64`，`aarch64` 选 `payroll-linux-arm64`。CI 在 Ubuntu 24.04 两种架构上分别原生构建并启动验证。

从相应版本的 GitHub Release 下载一个二进制和 `SHA256SUMS`，进入下载目录执行（以 amd64 为例）：

```sh
sha256sum --ignore-missing --check SHA256SUMS
install -m 0755 payroll-linux-amd64 /path/to/payroll-app/payroll
```

先创建示例中的部署目录，确保运行账户能读写其中的 `data/`，或能在首次启动时创建它。部署布局如下：

```text
payroll-app/
├── payroll
├── .env
└── data/
    └── payroll.sqlite3
```

在程序旁创建 `.env`，例如：

```dotenv
PORT=8765
```

从任意工作目录执行 `/path/to/payroll-app/payroll`。程序启动时读取同目录的 `.env`，已有进程环境变量优先。程序监听所有网卡，默认端口为 8765。更改配置后重启。单文件版固定使用程序旁的 `data/`。

迁移已有台账时，先停止旧服务并备份，将整个数据目录放在程序旁，再启动。空目录首次访问首页时会生成台账和 `data/initial-login.txt`。升级时停止服务、备份台账，校验新版本并只替换 `payroll`，随后重新启动。

### 通过 scp 更新正在运行的 8766 服务

首次将仓库根目录的 `update.sh` 上传到服务器，与正在运行的 `payroll` 放在同一目录。以后在本机执行（以下以 amd64 为例）：

```sh
scp payroll-linux-amd64 hrxz@192.168.3.86:/home/hrxz/app/payroll/payroll.new &&
ssh hrxz@192.168.3.86 'bash /home/hrxz/app/payroll/update.sh'
```

脚本依赖 Linux 的 Bash、ss 和 flock，以当前用户运行。它核对 8766 的监听进程属于本目录后再停止，保留旧程序为 `payroll.previous`，替换后在 8766 端口启动新版。新版无法监听时尝试恢复旧程序；日志追加到 `payroll.log`。请在上传前核对 Release 的 SHA256SUMS，并按需备份台账；脚本仅回退程序文件。

### 自行构建和验证

在目标平台的构建机上使用工程锁定的 Node 和 pnpm，安装依赖后运行：

```sh
pnpm build:sea
python3 scripts/check-sea.py
```

产物为 `release/payroll`。构建脚本只嵌入生产服务端模块、前端资源和启动入口。验证脚本用临时目录检查配置、静态文件、登录、台账保存及重启读回。GitHub Actions 在 PR、main 推送和手动运行时上传两种架构的产物；推送 `v*` 标签且验证通过后，发布两个可执行文件及 `SHA256SUMS`。

## Docker Compose

容器运行编译后的 Node 服务。Compose 默认在宿主机所有网络接口发布 `8765` 端口，使用当前目录下的 `data/` 持久化数据库和初始登录文件。已有台账时先停止使用该库的旧服务。首次使用空目录时，首次访问页面会创建台账。

```sh
mkdir -p data
docker compose up -d --build
```

从工程根目录执行以上命令，容器使用镜像内的 `node` 用户。Linux 上，挂载目录的所有者应与容器用户匹配（常规 Docker 配置下为 UID 1000），并确保该用户可以读写数据库。Compose 固定挂载与 `compose.yaml` 同级的 `data/` 目录，可通过 `PAYROLL_PORT` 指定宿主机端口。浏览器可直接使用宿主机的局域网 IP 或域名访问；提交操作按当前请求来源校验。

## 工程目录

- `src/routes/` 和 `src/ui/` 提供登录、薪酬总览、员工档案、月度台账、工资条和薪酬分析。StyleX 定义组件样式，基础 CSS 保留原有的全局、上下文和响应式规则。
- `src/api/` 定义 oRPC 契约、Zod 模型和浏览器客户端。`src/server.ts` 处理同源请求，`src/server/` 管理认证、数据库事务和版本校验。管理员接口沿用 `GET /api/state` 和 `POST /api/state`。
- `dist/` 保留可直接打开的静态演示版及网页和历史脚本共用的 Excel 资源。新服务的构建产物位于 `.output/`。
- `scripts/` 保留历史导入工具，Python 脚本通过 `storage.py` 读写同一数据库。旧版 `server.py` 用于行为对照和回退。

## 代码规范

源码文件使用小写短横线命名，例如 `employee-dialogs.tsx`；React 组件名沿用 PascalCase。测试和生成文件可带 `.test`、`.gen` 后缀，TanStack 根路由按框架约定保留 `__root.tsx`。

`pnpm format` 使用 Oxfmt 格式化，`pnpm lint` 运行 Oxlint 和文件命名检查。`pnpm check` 一次执行静态检查、格式检查和 TypeScript 类型检查。

## 验证

```sh
uv python install 3.12
pnpm exec playwright install chromium
pnpm build
pnpm check
pnpm test
```

测试在临时目录创建合成台账，核对 Python 与 Node 的读写兼容、修订号冲突、历史版本保护、浏览器交互和不同宽度下的响应式布局。本机已有 Chrome 时可使用 `PLAYWRIGHT_CHANNEL=chrome pnpm test`。

## 台账和登录

SQLite 将员工与薪资标准存入 `employee`、`salary_standard`。每位员工每月有一条 `payroll_entry`，其 `payroll_revision` 按员工独立编号，保存当时的工号、姓名、部门和以分为单位的金额。分项保存在 `payroll_detail`。原月份批次号独立保留，以兼容历史版本入口和导入工具。

旧库首次由新版服务打开时会在一个事务内迁移。升级前用 SQLite 的备份功能备份 `data/payroll.sqlite3`。服务核对新表重建出的台账与原记录，保留原确认链接、撤回标识和已有签名。旧库只有签收状态的历史导入记录会保留该状态，签名和时间按原有数据保留为空。`state` 是供原接口和 Python 工具使用的兼容视图。

服务使用项目内的 `data/payroll.sqlite3`。首次创建空台账时，管理员初始凭据保存在同目录的 `initial-login.txt`。整个数据目录已加入 Git 忽略规则。

- **从交接包启动**：首次运行前，将包内整个 `payroll-data/` 解压并命名为工程根目录下的 `data/`，使用随包凭据登录。
- **从旧版升级**：停止旧服务，备份旧目录（`./payroll-data/` 或更早版本的 `../payroll-data/`）。确认 `./data/` 尚不存在后，将整个旧目录复制为 `./data/`，然后启动。如果两处已有台账，先备份并确认要使用的副本。

## 导入历史薪资标准

专项脚本使用可选依赖组。默认执行核对，确认结果后可追加 `--apply` 写入。

```sh
uv run --locked --group salary-import scripts/import-employee-standards.py "/path/to/历年工资标准.xlsx"
```

## 同步历史月度工资表

日常工资表通过网页的「薪资台账 → 导入工资表」导入，可省略部门列。首次为员工建立当月台账时，系统保存其员工档案中的部门快照；同月更正沿用该快照。批量迁移历史台账时，可在项目根目录用项目指定的 Node 26解析工资表。文件名需包含工资所属年月，输出文件应保存在台账目录内。

```sh
node scripts/sync-payroll.cjs "/path/to/2026年6月工资表.xlsx" "/path/to/2026年7月工资表.xlsx" > data/历史工资批次.json
```

解析成功并核对批次后，运行独立的导入脚本写入本地 SQLite 台账。此步骤无需启动 Web 服务。同一月份重复导入相同文件会跳过，遇到同月已有不同版本时，整批取消写入。

```sh
uv run --locked scripts/import-payroll-batches.py < data/历史工资批次.json
```

## 钉钉工作通知

「员工薪资档案」的「同步 userId」会同步全部员工，逐人按姓名搜索并核对工号；匹配失败或 userId 已被其他员工绑定时跳过并保留原值，成功匹配的结果统一保存。弹窗显示每人的处理结果；若台账发生修订冲突或保存失败，相关结果标记为「未保存」，刷新后可重试。

员工信息表单的 userId 旁可点击「获取」，先按当前姓名精确搜索钉钉员工，再逐个查询详情核对姓名与工号，唯一匹配后填入，点击「保存」才更新绑定。未找到、匹配多人或接口异常会弹窗提示。应用需开通「搜索企业通讯录的权限」（`qyapi_addresslist_search`）及「成员信息读权限」（`qyapi_get_member`，查询用户详情），并确保通讯录权限范围覆盖目标员工；此功能不再依赖部门列表和部门成员列表接口，也不依赖个人授权权限 Contact.User.Read；工号需在钉钉通讯录中填写。

在部署目录的 `.env` 设置企业内部应用的 `DINGTALK_APP_KEY`、`DINGTALK_APP_SECRET`、`DINGTALK_AGENT_ID`，另设 `DINGTALK_CORP_ID`（点击钉钉开发者后台右上角企业头像，在企业信息卡片复制 CorpId）和 `PAYROLL_PUBLIC_ORIGIN`（员工手机可达的 HTTP 或 HTTPS 源，例如内网联调使用 `http://192.168.3.86:8766`，正式使用建议选择 `https://payroll.example.com`，不含路径或结尾斜杠），在钉钉后台配置相应网页应用可信域名及端内免登。反向代理至少转发 `/receipt/`，保留 Host 并传递实际访问协议。重启服务。服务器需能通过 HTTPS 访问 `api.dingtalk.com` 和 `oapi.dingtalk.com`。

在「薪资台账」可上传整月工资表，也可只上传单个或几个员工的完整工资明细。同月按工号匹配，保存后，工资条列表直接显示每位员工当月最新的薪资明细。更正金额或明细会为该员工追加一个待发放版本，需要手动推送并重新签收。历史工资条的员工通知链接立即失效，打开时显示与已撤回相同的提示。管理员可在历史版本中查看原明细和签收记录。未上传或明细相同的员工保留原工资条、通知链接和确认记录。

「系统配置 → 钉钉工作通知」可编辑通知标题、正文及按钮文字。首次推送和再次提醒共用这套文案，升级后沿用原首次推送模板。保存后从下一次发送起生效。模板中的 `{年}`、`{月}` 会替换为该工资条的所属年份和月份。

管理员可在「系统配置 → 工资条访问」切换「验证钉钉 user_id」。默认开启。关闭后，任何持有有效工资条链接的人都能直接查看和手写签收，签收记录的钉钉身份留空。设置保存在 SQLite，立即对新旧链接生效。撤回和历史版本签收限制继续生效。

在「员工薪资档案」点击「设置」绑定本企业员工，留空可解除绑定。在「工资条」选择月份，核对当月最新版、员工和钉钉 userId 后手动推送。批量发放时，先按需筛选，在工资条表格中勾选已有钉钉绑定的待发放员工，也可通过表头全选当前筛选结果。选中后点击「批量推送」，核对名单后确认。系统逐人发送并显示各自的结果。通知卡片包含工资月份和「查看并确认」按钮。员工从钉钉打开后核对本人明细，点击「确认」后手写签名，再点击「提交签名」。签名笔迹和签收时间保存成功后，工资条状态更新为「已确认」。每次发放绑定到一版薪资快照，推送和再次提醒分别记录在 `delivery_attempt`，确认时间与签名记录在 `payslip_receipt`。钉钉明确拒绝时可手动重试；未确认时可手动「再次提醒」，复用原确认链接。发送结果不明时应先核对是否已收到；发送中和已确认的记录禁止再次提醒。在「工资条」列表可撤回已有发放链接且待确认的工资条。撤回后工资条回到「待发放」，重新推送会生成新链接。原通知链接会显示不可查看提示，员工无法读取明细或提交签名。「已受理」表示平台接单，不代表送达或签收。
