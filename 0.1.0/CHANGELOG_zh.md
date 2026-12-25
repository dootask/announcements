# 更新日志

## 0.1.0

- 首次发布 DooTask 插件「企业公告与必达回执（announcements）」。
- 支持公告工作台、置顶优先排序、多状态与分类筛选、自定义分类管理，首次启动自动预置高质量示例公告。
- 支持按 DooTask 组织树精准下发（全员 / 指定部门含子部门 / 指定成员）、Markdown 实时预览、安全附件上传下载、水印、评论开关、定时发布与到期自动下线。
- 支持必读回执签收、菜单未读角标精准同步（`badge_clear_on_open: false`）、机器人 Markdown 卡片推送（含 `.open-micro-app` 深链）与一键催办未读成员（带冷却防重）。
- 支持对外公开只读页（`/apps/announcements/p/<token>`）与标准 `iframe` 嵌入模式（透明背景、`ResizeObserver` 高度同步、匹配 `color-scheme`）。
