# Changelog

## 0.1.0

- Initial release of Enterprise Announcements & Read Receipts (`announcements`) for DooTask.
- Announcement board with pinned-first sorting, status/category/keyword filtering, and custom categories.
- Organization-tree targeting (all members, selected departments with sub-departments, selected users).
- Markdown editor with live preview, safe attachment upload/download, watermark toggle, comments toggle, scheduled publishing, and auto-expiration.
- Mandatory read receipts with real-time `setAppBadge` menu badge sync (`badge_clear_on_open: false`), bot push cards with `.open-micro-app` deep links, and one-click unread nudge with cooldown.
- Public read-only share links (`/apps/announcements/p/<token>`) with `iframe` embed mode (`?embed=1&hideHeader=1&theme=&lang=`) and `ResizeObserver` height sync.
