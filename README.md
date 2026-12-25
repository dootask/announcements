# Announcements

Enterprise announcements and mandatory read receipts plugin for DooTask.

## Highlights

- **Announcement Workbench & Categories**: Pinned-first chronological feed with status filters (All, Unread Mandatory, Published, Scheduled, Draft, Expired), custom categories, and keyword search.
- **Organization-Tree Targeting**: Publish to All Members, Selected Departments (with sub-departments), or Specific Members directly via DooTask's organization directory and native `selectUsers`.
- **Rich Markdown & Safe Attachments**: Write with live Markdown preview, upload/download attachments (dangerous extensions like `.html/.js/.svg/.php` blocked), toggle diagonal user watermark, comments, scheduled publishing, and auto-expiration.
- **Mandatory Receipts & Real-Time Badge**: Tracks exact unread mandatory announcements per user via `setAppBadge` (`badge_clear_on_open: false`). Signing "I have read and acknowledged" updates the menu badge immediately.
- **Bot Push & One-Click Nudge**: Automatically sends Markdown bot cards with `.open-micro-app` deep links upon publishing, and lets publishers nudge all unread members with cooldown protection.
- **Public Read-Only & Iframe Embed**: Optional per-announcement public links (`/apps/announcements/p/<token>`) strictly isolated from internal read receipts and comments, with full `?embed=1&hideHeader=1&theme=light|dark&lang=zh|en` and `ResizeObserver` height sync.
