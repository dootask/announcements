import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'

const DB_KEY = Symbol.for('announcements.db.singleton')
const DB_PATH_KEY = Symbol.for('announcements.db.path')

export function resolveDbPath(): string {
  if (process.env.ANNOUNCEMENTS_DB_PATH) {
    return process.env.ANNOUNCEMENTS_DB_PATH
  }
  const prodDir = '/app/data'
  if (process.env.NODE_ENV === 'production' || fs.existsSync(prodDir)) {
    return path.join(prodDir, 'announcements.db')
  }
  return path.join(process.cwd(), 'data', 'announcements.db')
}

export function getDb(): Database.Database {
  const g = globalThis as unknown as Record<symbol, unknown>
  const targetPath = resolveDbPath()
  if (g[DB_KEY] && g[DB_PATH_KEY] === targetPath) {
    return g[DB_KEY] as Database.Database
  }

  if (g[DB_KEY]) {
    try {
      ;(g[DB_KEY] as Database.Database).close()
    } catch {
      // ignore
    }
  }

  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true })
  }

  const db = new Database(targetPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')

  initSchema(db)
  seedInitialData(db)

  g[DB_KEY] = db
  g[DB_PATH_KEY] = targetPath
  return db
}

export function resetDbForTesting(): void {
  const g = globalThis as unknown as Record<symbol, unknown>
  if (g[DB_KEY]) {
    try {
      ;(g[DB_KEY] as Database.Database).close()
    } catch {
      // ignore
    }
  }
  g[DB_KEY] = undefined
  g[DB_PATH_KEY] = undefined
}

function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#84c56a',
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      content_md TEXT NOT NULL DEFAULT '',
      category_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      is_pinned INTEGER NOT NULL DEFAULT 0,
      require_ack INTEGER NOT NULL DEFAULT 0,
      watermark_enabled INTEGER NOT NULL DEFAULT 0,
      comments_enabled INTEGER NOT NULL DEFAULT 1,
      scope_type TEXT NOT NULL DEFAULT 'all',
      scope_department_ids TEXT NOT NULL DEFAULT '[]',
      scope_department_names TEXT NOT NULL DEFAULT '[]',
      include_sub_departments INTEGER NOT NULL DEFAULT 1,
      scope_user_ids TEXT NOT NULL DEFAULT '[]',
      scope_users_json TEXT NOT NULL DEFAULT '[]',
      target_user_ids_json TEXT NOT NULL DEFAULT '[]',
      target_users_json TEXT NOT NULL DEFAULT '[]',
      scheduled_at TEXT,
      published_at TEXT,
      expires_at TEXT,
      revoked_at TEXT,
      public_enabled INTEGER NOT NULL DEFAULT 0,
      public_token TEXT UNIQUE,
      attachments_json TEXT NOT NULL DEFAULT '[]',
      author_id INTEGER NOT NULL,
      author_name TEXT NOT NULL,
      author_avatar TEXT DEFAULT '',
      view_count INTEGER NOT NULL DEFAULT 0,
      last_nudge_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_announcements_status ON announcements(status);
    CREATE INDEX IF NOT EXISTS idx_announcements_category ON announcements(category_id);
    CREATE INDEX IF NOT EXISTS idx_announcements_pinned_pub ON announcements(is_pinned DESC, published_at DESC);
    CREATE INDEX IF NOT EXISTS idx_announcements_public_token ON announcements(public_token);

    CREATE TABLE IF NOT EXISTS announcement_receipts (
      announcement_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      user_name TEXT NOT NULL DEFAULT '',
      user_avatar TEXT DEFAULT '',
      first_read_at TEXT NOT NULL,
      acked_at TEXT,
      PRIMARY KEY (announcement_id, user_id),
      FOREIGN KEY (announcement_id) REFERENCES announcements(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_receipts_user ON announcement_receipts(user_id);

    CREATE TABLE IF NOT EXISTS announcement_comments (
      id TEXT PRIMARY KEY,
      announcement_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      user_name TEXT NOT NULL DEFAULT '',
      user_avatar TEXT DEFAULT '',
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (announcement_id) REFERENCES announcements(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_comments_ann ON announcement_comments(announcement_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS announcement_nudges (
      id TEXT PRIMARY KEY,
      announcement_id TEXT NOT NULL,
      operator_id INTEGER NOT NULL,
      operator_name TEXT NOT NULL DEFAULT '',
      target_count INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (announcement_id) REFERENCES announcements(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS uploaded_files (
      id TEXT PRIMARY KEY,
      announcement_id TEXT,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      uploader_id INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sys_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `)
}

const DEFAULT_CATEGORIES = [
  { id: 'cat_policy', name: '公司制度', color: '#84c56a', sortOrder: 10 },
  { id: 'cat_hr', name: '人事通知', color: '#2f7ae5', sortOrder: 20 },
  { id: 'cat_holiday', name: '放假安排', color: '#f5a524', sortOrder: 30 },
  { id: 'cat_security', name: '安全合规', color: '#f04a4a', sortOrder: 40 },
  { id: 'cat_release', name: '版本通告', color: '#7c5dfa', sortOrder: 50 },
]

function seedInitialData(db: Database.Database): void {
  const now = new Date().toISOString()

  const catCount = (
    db.prepare('SELECT COUNT(*) AS c FROM categories').get() as { c: number }
  ).c
  if (catCount === 0) {
    const insertCat = db.prepare(
      `INSERT INTO categories (id, name, color, sort_order, is_default, created_at)
       VALUES (?, ?, ?, ?, 1, ?)`,
    )
    for (const c of DEFAULT_CATEGORIES) {
      insertCat.run(c.id, c.name, c.color, c.sortOrder, now)
    }
  }

  if (process.env.ANNOUNCEMENTS_SKIP_SEED === 'true') {
    return
  }

  const annCount = (
    db.prepare('SELECT COUNT(*) AS c FROM announcements').get() as { c: number }
  ).c
  if (annCount > 0) return

  const t1 = new Date(Date.now() - 2 * 3600_000).toISOString()
  const t2 = new Date(Date.now() - 24 * 3600_000).toISOString()
  const t3 = new Date(Date.now() - 72 * 3600_000).toISOString()
  const publicToken = `pub_${crypto.randomBytes(8).toString('hex')}`

  const insertAnn = db.prepare(`
    INSERT INTO announcements (
      id, title, summary, content_md, category_id, status,
      is_pinned, require_ack, watermark_enabled, comments_enabled,
      scope_type, scope_department_ids, scope_department_names, include_sub_departments,
      scope_user_ids, scope_users_json, target_user_ids_json, target_users_json,
      scheduled_at, published_at, expires_at, revoked_at,
      public_enabled, public_token, attachments_json,
      author_id, author_name, author_avatar, view_count, last_nudge_at,
      created_at, updated_at
    ) VALUES (
      ?, ?, ?, ?, ?, 'published',
      ?, ?, ?, ?,
      'all', '[]', '[]', 1,
      '[]', '[]', '[]', '[]',
      NULL, ?, NULL, NULL,
      ?, ?, '[]',
      1, '行政与合规部', '', ?, NULL,
      ?, ?
    )
  `)

  // 1. 置顶 + 必读需回执的公司制度
  insertAnn.run(
    'ann_seed_policy',
    '2026 年度信息安全与远程办公规范（必读回执）',
    '明确办公设备加密、账号双因素认证、客户资料防外泄及远程接入安全红线，请全员阅读并点击底部回执确认。',
    [
      '## 一、适用范围',
      '本规范适用于公司全体正式员工、实习生及外包协作人员，自发布之日起生效。',
      '',
      '## 二、核心安全要求',
      '1. **账号与认证**：DooTask、代码仓库及生产后台均须开启强口令与双因素认证（2FA），严禁多人共用账号。',
      '2. **终端与数据**：工作电脑需开启磁盘加密与 5 分钟自动锁屏；禁止将未脱敏客户数据上传至个人网盘或公共 AI 工具。',
      '3. **远程办公**：在公共网络环境下办公必须接入公司 VPN，敏感会议请避免在公共场所外放。',
      '',
      '## 三、回执要求',
      '> 请在阅读完毕后点击页面下方 **「我已阅读并知晓」** 完成签收，合规团队将在本周五统计全员达成情况。',
    ].join('\n'),
    'cat_security',
    1, // is_pinned
    1, // require_ack
    1, // watermark_enabled
    1, // comments_enabled
    t1,
    0, // public_enabled
    null,
    18,
    t1,
    t1,
  )

  // 2. 放假通知
  insertAnn.run(
    'ann_seed_holiday',
    '2026 年元旦放假及节日期间值班安排通知',
    '元旦放假 1 天（1 月 1 日），请各部门提前做好项目交付与客户值守交接，节前务必检查办公区水电安全。',
    [
      '各位同事：',
      '',
      '根据国家法定节假日安排并结合公司业务实际，现将 **2026 年元旦放假安排** 通知如下：',
      '',
      '| 事项 | 时间 / 说明 |',
      '| --- | --- |',
      '| 放假时间 | 2026 年 1 月 1 日（周四），共 1 天 |',
      '| 恢复办公 | 2026 年 1 月 2 日（周五）正常上班 |',
      '| 紧急值班 | 运维与客户成功团队按排班表 7×24 响应 |',
      '',
      '### 温馨提示',
      '- 请各研发与交付小组在 **12 月 31 日 17:00** 前完成版本封板与风险评估。',
      '- 离开工位前请关闭显示器、空调及插座电源，妥善保管个人物品。',
      '- 祝大家元旦快乐，阖家安康！',
    ].join('\n'),
    'cat_holiday',
    0, // is_pinned
    0, // require_ack
    0, // watermark_enabled
    1, // comments_enabled
    t2,
    0, // public_enabled
    null,
    24,
    t2,
    t2,
  )

  // 3. 支持对外公开分享的版本与服务通告
  insertAnn.run(
    'ann_seed_public',
    'DooTask 协作平台季度更新与对外服务说明',
    '本公告已开启对外公开只读链接，支持直接分享给客户与合作伙伴，或以 iframe 形式嵌入企业门户展示。',
    [
      '## 季度重点升级',
      '本季度我们围绕 **组织协同效率** 与 **消息触达体验** 完成了多项核心升级：',
      '',
      '- **应用窗口协议 v2**：桌面与移动端统一沉浸式顶栏，切换与返回更流畅。',
      '- **企业公告与必达回执**：支持按部门树精准下发、未读角标实时同步、机器人卡片直达与一键催办。',
      '- **外部协作嵌入**：支持将对外通告以只读网页或 `iframe` 形式嵌入客户门户，内部回执与评论严格隔离。',
      '',
      '如需了解更多产品路线图或反馈建议，欢迎联系客户成功团队。',
    ].join('\n'),
    'cat_release',
    0, // is_pinned
    0, // require_ack
    0, // watermark_enabled
    1, // comments_enabled
    t3,
    1, // public_enabled
    publicToken,
    31,
    t3,
    t3,
  )
}
