# 企业公告与必达回执（Announcements）— DooTask 插件

企业公告发布、组织树精准下发、必达回执签收、菜单未读角标同步、机器人推送与一键催办、对外公开只读页与 `iframe` 嵌入系统。appid `announcements`，TanStack Start 单镜像全栈，遵循 DooTask 应用协议 v2（主程序 `>= 1.11.0`，`@dootask/tools` 3.x）。

## 本地参考：先读本地，别联网

查 DooTask API / 约定 / 主程序行为时优先读本机源码，**别上网搜 DooTask**：

| 代表词 | 用途 | 本机本地路径 | 在线仓库（clone 源） |
| --- | --- | --- | --- |
| `ref:dootask` | 主程序源码（含 `docs/microapp-window/contract.md`） | `/home/coder/workspaces/dootask` | `kuaifan/dootask`（公开） |
| `ref:tools` | `@dootask/tools` 3.x 前端库 + Go/Node/Python SDK | `/home/coder/workspaces/dootask-tools` | `dootask/tools`（公开） |
| `ref:forms` | 同栈样板·TanStack Start + 公开页 + iframe 嵌入 + 附件 | `/home/coder/workspaces/dootask-plugins/forms` | `dootask/forms`（公开） |
| `ref:timesheet` | 同栈样板·TanStack Start + Nitro scheduledTasks + 部门树 + 角标 | `/home/coder/workspaces/dootask-plugins/timesheet` | `dootask/timesheet`（公开） |

## 雷区（踩了就 404 / 鉴权失败 / 装不上）

- **basePath 四处必须一致**，全是 `/apps/announcements`：`src/vite.config.ts` 的 `base: '/apps/announcements/'`、`src/src/router.tsx` 的 `basepath: '/apps/announcements'`、`0.1.0/nginx.conf` 的 `location`、`0.1.0/config.yml` 的 `menu_items.url`。
- `src/vite.config.ts` 的 `nitro({ baseURL: '/' })` 必须保持 `'/'`，对齐 `0.1.0/nginx.conf` 剥前缀转发 `/apps/announcements/assets/` → `http://announcements:3000/assets/`。
- **DooTaskClient 路径规范**：后端 `DooTaskClient.get/post` 必须带 `/api/` 前缀（如 `/api/contacts/departments`、`/api/users/search`）；`0.1.0/config.yml` 的 `permissions` 不带 `api/` 前缀。
- **CSS 扫描与分层**：`src/src/styles.css` 必须使用 `@import 'tailwindcss' source('./');`，自定义基础类放 `@layer components`；`src/.gitignore` 与 `src/.dockerignore` 均排除 `node_modules`/`.output`/`.nitro`/`.tanstack`/`dist`。
- **SQLite 单例**：挂在 `globalThis[Symbol.for('announcements.db.singleton')]` 并开启 WAL，持久化卷挂载 `/app/data`。
- **菜单角标与定时任务**：`0.1.0/config.yml` 设 `badge_clear_on_open: false`，通过 `setAppBadge` 下推用户「必读未确认」公告准确计数；Nitro `scheduledTasks` 每分钟运行 `announcements:schedule-check` 自动执行定时发布与到期自动下线。
- **公开页严格隔离**：`/apps/announcements/p/*` 与 `/apps/announcements/api/public/*` 免登录只读，仅返回公告正文与绑定附件，绝不泄露内部已读/未读名单与内部评论；`embed=1` 下 `body` 与容器透明，通过 `ResizeObserver` 发送 `{ type: 'dootask:announcements:resize', height }`。
- **UI 与主程序对齐**：`chrome: immersive`，`body` 透明，`html` 的 `color-scheme` 跟随主题，语言完全自动跟随主程序（**禁止手动语言切换按钮**），重要操作走 `@dootask/tools` `dialog.confirm`。

## 命令

```bash
cd src && pnpm install && pnpm dev                                # 本地开发（脱离宿主自动降级）
cd src && npx tsc --noEmit && pnpm test && pnpm build             # 类型检查 + 单测 + 生产构建
/home/coder/workspaces/dootask-skills/skills/create-plugin/scripts/build_image.sh /home/coder/workspaces/dootask-plugins/announcements 0.1.0
```

## 目录

`src/` 源码 + Dockerfile；`0.1.0/` 版本目录（`config.yml`/`docker-compose.yml`/`nginx.conf`/`openapi.yaml`/`CHANGELOG*.md`/`ai-kb/`）；`.build.yml` 构建配置；`.github/workflows/` CI 与发版流水线。
