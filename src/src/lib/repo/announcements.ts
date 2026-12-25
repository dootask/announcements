import crypto from 'node:crypto'
import { getDb } from '#/lib/db'
import { getPluginSettings } from '#/lib/repo/settings'
import { isUserInAnnouncementScope } from '#/lib/scope'
import type {
  Announcement,
  AnnouncementListItem,
  AnnouncementStatus,
  AttachmentRef,
  CommentItem,
  DepartmentLite,
  PublicAnnouncement,
  ReceiptRecord,
  ReceiptStats,
  ScopeType,
  UserLite,
} from '#/lib/types'

interface AnnouncementRow {
  id: string
  title: string
  summary: string
  content_md: string
  category_id: string
  category_name?: string | null
  category_color?: string | null
  status: AnnouncementStatus
  is_pinned: number
  require_ack: number
  watermark_enabled: number
  comments_enabled: number
  scope_type: ScopeType
  scope_department_ids: string
  scope_department_names: string
  include_sub_departments: number
  scope_user_ids: string
  scope_users_json: string
  target_user_ids_json: string
  target_users_json: string
  scheduled_at: string | null
  published_at: string | null
  expires_at: string | null
  revoked_at: string | null
  public_enabled: number
  public_token: string | null
  attachments_json: string
  author_id: number
  author_name: string
  author_avatar: string | null
  view_count: number
  last_nudge_at: string | null
  created_at: string
  updated_at: string
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function mapAnnouncementRow(row: AnnouncementRow): Announcement {
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    contentMd: row.content_md,
    categoryId: row.category_id,
    categoryName: row.category_name ?? undefined,
    categoryColor: row.category_color ?? undefined,
    status: row.status,
    isPinned: row.is_pinned === 1,
    requireAck: row.require_ack === 1,
    watermarkEnabled: row.watermark_enabled === 1,
    commentsEnabled: row.comments_enabled === 1,
    scopeType: row.scope_type,
    scopeDepartmentIds: safeJson<Array<number>>(row.scope_department_ids, []),
    scopeDepartmentNames: safeJson<Array<string>>(row.scope_department_names, []),
    includeSubDepartments: row.include_sub_departments === 1,
    scopeUserIds: safeJson<Array<number>>(row.scope_user_ids, []),
    scopeUsers: safeJson<Array<UserLite>>(row.scope_users_json, []),
    targetUserIds: safeJson<Array<number>>(row.target_user_ids_json, []),
    targetUsers: safeJson<Array<UserLite>>(row.target_users_json, []),
    scheduledAt: row.scheduled_at,
    publishedAt: row.published_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    publicEnabled: row.public_enabled === 1,
    publicToken: row.public_token,
    attachments: safeJson<Array<AttachmentRef>>(row.attachments_json, []),
    authorId: row.author_id,
    authorName: row.author_name,
    authorAvatar: row.author_avatar || undefined,
    viewCount: row.view_count,
    lastNudgeAt: row.last_nudge_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function getAnnouncementById(id: string): Announcement | null {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT a.*, c.name AS category_name, c.color AS category_color
       FROM announcements a
       LEFT JOIN categories c ON c.id = a.category_id
       WHERE a.id = ?`,
    )
    .get(id) as AnnouncementRow | undefined
  return row ? mapAnnouncementRow(row) : null
}

export interface CreateAnnouncementInput {
  title: string
  summary?: string
  contentMd: string
  categoryId: string
  status: 'draft' | 'scheduled' | 'published'
  isPinned?: boolean
  requireAck?: boolean
  watermarkEnabled?: boolean
  commentsEnabled?: boolean
  scopeType?: ScopeType
  scopeDepartmentIds?: Array<number>
  scopeDepartmentNames?: Array<string>
  includeSubDepartments?: boolean
  scopeUserIds?: Array<number>
  scopeUsers?: Array<UserLite>
  targetUserIds?: Array<number>
  targetUsers?: Array<UserLite>
  scheduledAt?: string | null
  expiresAt?: string | null
  publicEnabled?: boolean
  attachments?: Array<AttachmentRef>
  authorId: number
  authorName: string
  authorAvatar?: string
}

export function createAnnouncement(input: CreateAnnouncementInput): Announcement {
  const db = getDb()
  const id = `ann_${crypto.randomBytes(8).toString('hex')}`
  const now = new Date().toISOString()
  const publicEnabled = Boolean(input.publicEnabled)
  const publicToken = publicEnabled
    ? `pub_${crypto.randomBytes(8).toString('hex')}`
    : null
  const publishedAt = input.status === 'published' ? now : null
  const scheduledAt = input.status === 'scheduled' ? input.scheduledAt ?? null : null
  const summary =
    input.summary?.trim() ||
    input.contentMd
      .replace(/[#>*`[\]()_~|-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140)

  db.prepare(`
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
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, NULL,
      ?, ?, ?,
      ?, ?, ?, 0, NULL,
      ?, ?
    )
  `).run(
    id,
    input.title.trim(),
    summary,
    input.contentMd,
    input.categoryId,
    input.status,
    input.isPinned ? 1 : 0,
    input.requireAck ? 1 : 0,
    input.watermarkEnabled ? 1 : 0,
    input.commentsEnabled === false ? 0 : 1,
    input.scopeType ?? 'all',
    JSON.stringify(input.scopeDepartmentIds ?? []),
    JSON.stringify(input.scopeDepartmentNames ?? []),
    input.includeSubDepartments === false ? 0 : 1,
    JSON.stringify(input.scopeUserIds ?? []),
    JSON.stringify(input.scopeUsers ?? []),
    JSON.stringify(input.targetUserIds ?? []),
    JSON.stringify(input.targetUsers ?? []),
    scheduledAt,
    publishedAt,
    input.expiresAt ?? null,
    publicEnabled ? 1 : 0,
    publicToken,
    JSON.stringify(input.attachments ?? []),
    input.authorId,
    input.authorName,
    input.authorAvatar ?? '',
    now,
    now,
  )

  return getAnnouncementById(id)!
}

export interface UpdateAnnouncementInput {
  title?: string
  summary?: string
  contentMd?: string
  categoryId?: string
  status?: AnnouncementStatus
  isPinned?: boolean
  requireAck?: boolean
  watermarkEnabled?: boolean
  commentsEnabled?: boolean
  scopeType?: ScopeType
  scopeDepartmentIds?: Array<number>
  scopeDepartmentNames?: Array<string>
  includeSubDepartments?: boolean
  scopeUserIds?: Array<number>
  scopeUsers?: Array<UserLite>
  targetUserIds?: Array<number>
  targetUsers?: Array<UserLite>
  scheduledAt?: string | null
  publishedAt?: string | null
  expiresAt?: string | null
  revokedAt?: string | null
  publicEnabled?: boolean
  attachments?: Array<AttachmentRef>
}

export function updateAnnouncement(
  id: string,
  patch: UpdateAnnouncementInput,
): Announcement | null {
  const existing = getAnnouncementById(id)
  if (!existing) return null

  const now = new Date().toISOString()
  const nextPublicEnabled =
    patch.publicEnabled !== undefined ? patch.publicEnabled : existing.publicEnabled
  let nextPublicToken = existing.publicToken
  if (nextPublicEnabled && !nextPublicToken) {
    nextPublicToken = `pub_${crypto.randomBytes(8).toString('hex')}`
  }

  const nextContent =
    patch.contentMd !== undefined ? patch.contentMd : existing.contentMd
  const nextSummary =
    patch.summary !== undefined
      ? patch.summary.trim()
      : existing.summary ||
        nextContent
          .replace(/[#>*`[\]()_~|-]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 140)

  const db = getDb()
  db.prepare(`
    UPDATE announcements SET
      title = ?,
      summary = ?,
      content_md = ?,
      category_id = ?,
      status = ?,
      is_pinned = ?,
      require_ack = ?,
      watermark_enabled = ?,
      comments_enabled = ?,
      scope_type = ?,
      scope_department_ids = ?,
      scope_department_names = ?,
      include_sub_departments = ?,
      scope_user_ids = ?,
      scope_users_json = ?,
      target_user_ids_json = ?,
      target_users_json = ?,
      scheduled_at = ?,
      published_at = ?,
      expires_at = ?,
      revoked_at = ?,
      public_enabled = ?,
      public_token = ?,
      attachments_json = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    patch.title !== undefined ? patch.title.trim() : existing.title,
    nextSummary,
    nextContent,
    patch.categoryId ?? existing.categoryId,
    patch.status ?? existing.status,
    (patch.isPinned ?? existing.isPinned) ? 1 : 0,
    (patch.requireAck ?? existing.requireAck) ? 1 : 0,
    (patch.watermarkEnabled ?? existing.watermarkEnabled) ? 1 : 0,
    (patch.commentsEnabled ?? existing.commentsEnabled) ? 1 : 0,
    patch.scopeType ?? existing.scopeType,
    JSON.stringify(patch.scopeDepartmentIds ?? existing.scopeDepartmentIds),
    JSON.stringify(patch.scopeDepartmentNames ?? existing.scopeDepartmentNames),
    (patch.includeSubDepartments ?? existing.includeSubDepartments) ? 1 : 0,
    JSON.stringify(patch.scopeUserIds ?? existing.scopeUserIds),
    JSON.stringify(patch.scopeUsers ?? existing.scopeUsers),
    JSON.stringify(patch.targetUserIds ?? existing.targetUserIds),
    JSON.stringify(patch.targetUsers ?? existing.targetUsers),
    patch.scheduledAt !== undefined ? patch.scheduledAt : existing.scheduledAt,
    patch.publishedAt !== undefined ? patch.publishedAt : existing.publishedAt,
    patch.expiresAt !== undefined ? patch.expiresAt : existing.expiresAt,
    patch.revokedAt !== undefined ? patch.revokedAt : existing.revokedAt,
    nextPublicEnabled ? 1 : 0,
    nextPublicToken,
    JSON.stringify(patch.attachments ?? existing.attachments),
    now,
    id,
  )

  return getAnnouncementById(id)
}

export function deleteAnnouncement(id: string): boolean {
  const db = getDb()
  const res = db.prepare('DELETE FROM announcements WHERE id = ?').run(id)
  return res.changes > 0
}

export function recordRead(params: {
  announcementId: string
  userId: number
  userName: string
  userAvatar?: string
}): ReceiptRecord {
  const db = getDb()
  const now = new Date().toISOString()

  const existing = db
    .prepare(
      'SELECT * FROM announcement_receipts WHERE announcement_id = ? AND user_id = ?',
    )
    .get(params.announcementId, params.userId) as
    | {
        announcement_id: string
        user_id: number
        user_name: string
        user_avatar: string | null
        first_read_at: string
        acked_at: string | null
      }
    | undefined

  if (!existing) {
    db.prepare(
      `INSERT INTO announcement_receipts (
        announcement_id, user_id, user_name, user_avatar, first_read_at, acked_at
      ) VALUES (?, ?, ?, ?, ?, NULL)`,
    ).run(
      params.announcementId,
      params.userId,
      params.userName,
      params.userAvatar ?? '',
      now,
    )
    db.prepare(
      'UPDATE announcements SET view_count = view_count + 1 WHERE id = ?',
    ).run(params.announcementId)
    return {
      announcementId: params.announcementId,
      userId: params.userId,
      userName: params.userName,
      userAvatar: params.userAvatar,
      firstReadAt: now,
      ackedAt: null,
    }
  }

  db.prepare(
    'UPDATE announcements SET view_count = view_count + 1 WHERE id = ?',
  ).run(params.announcementId)

  return {
    announcementId: existing.announcement_id,
    userId: existing.user_id,
    userName: existing.user_name,
    userAvatar: existing.user_avatar || undefined,
    firstReadAt: existing.first_read_at,
    ackedAt: existing.acked_at,
  }
}

export function recordAck(params: {
  announcementId: string
  userId: number
  userName: string
  userAvatar?: string
}): ReceiptRecord {
  const db = getDb()
  const now = new Date().toISOString()

  const existing = db
    .prepare(
      'SELECT * FROM announcement_receipts WHERE announcement_id = ? AND user_id = ?',
    )
    .get(params.announcementId, params.userId) as
    | {
        announcement_id: string
        user_id: number
        user_name: string
        user_avatar: string | null
        first_read_at: string
        acked_at: string | null
      }
    | undefined

  if (!existing) {
    db.prepare(
      `INSERT INTO announcement_receipts (
        announcement_id, user_id, user_name, user_avatar, first_read_at, acked_at
      ) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      params.announcementId,
      params.userId,
      params.userName,
      params.userAvatar ?? '',
      now,
      now,
    )
    return {
      announcementId: params.announcementId,
      userId: params.userId,
      userName: params.userName,
      userAvatar: params.userAvatar,
      firstReadAt: now,
      ackedAt: now,
    }
  }

  const ackedAt = existing.acked_at ?? now
  if (!existing.acked_at) {
    db.prepare(
      `UPDATE announcement_receipts
       SET acked_at = ?, user_name = ?, user_avatar = ?
       WHERE announcement_id = ? AND user_id = ?`,
    ).run(
      ackedAt,
      params.userName,
      params.userAvatar ?? '',
      params.announcementId,
      params.userId,
    )
  }

  return {
    announcementId: existing.announcement_id,
    userId: existing.user_id,
    userName: params.userName,
    userAvatar: params.userAvatar,
    firstReadAt: existing.first_read_at,
    ackedAt,
  }
}

export function getReceiptForUser(
  announcementId: string,
  userId: number,
): ReceiptRecord | null {
  const db = getDb()
  const row = db
    .prepare(
      'SELECT * FROM announcement_receipts WHERE announcement_id = ? AND user_id = ?',
    )
    .get(announcementId, userId) as
    | {
        announcement_id: string
        user_id: number
        user_name: string
        user_avatar: string | null
        first_read_at: string
        acked_at: string | null
      }
    | undefined
  if (!row) return null
  return {
    announcementId: row.announcement_id,
    userId: row.user_id,
    userName: row.user_name,
    userAvatar: row.user_avatar || undefined,
    firstReadAt: row.first_read_at,
    ackedAt: row.acked_at,
  }
}

/** 计算指定用户当前「必读未确认」的已发布公告准确数量（用于 setAppBadge） */
export function countUnreadRequiredForUser(params: {
  userId: number
  userDepartmentIds?: Array<number>
  allDepartments?: Array<Pick<DepartmentLite, 'id' | 'parentId'>>
}): number {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT a.*, c.name AS category_name, c.color AS category_color
       FROM announcements a
       LEFT JOIN categories c ON c.id = a.category_id
       WHERE a.status = 'published' AND a.require_ack = 1`,
    )
    .all() as Array<AnnouncementRow>

  if (rows.length === 0) return 0

  const ackedRows = db
    .prepare(
      'SELECT announcement_id FROM announcement_receipts WHERE user_id = ? AND acked_at IS NOT NULL',
    )
    .all(params.userId) as Array<{ announcement_id: string }>
  const ackedSet = new Set(ackedRows.map((r) => r.announcement_id))

  let count = 0
  for (const row of rows) {
    if (ackedSet.has(row.id)) continue
    const ann = mapAnnouncementRow(row)
    if (
      isUserInAnnouncementScope({
        announcement: ann,
        userId: params.userId,
        userDepartmentIds: params.userDepartmentIds,
        allDepartments: params.allDepartments,
      })
    ) {
      count += 1
    }
  }
  return count
}

export function listAnnouncementsForUser(params: {
  userId: number
  isAdmin: boolean
  userDepartmentIds?: Array<number>
  allDepartments?: Array<Pick<DepartmentLite, 'id' | 'parentId'>>
  tab?: 'board' | 'mine'
  status?: string
  categoryId?: string
  keyword?: string
}): { items: Array<AnnouncementListItem>; unreadRequiredCount: number } {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT a.*, c.name AS category_name, c.color AS category_color
       FROM announcements a
       LEFT JOIN categories c ON c.id = a.category_id
       ORDER BY a.is_pinned DESC, COALESCE(a.published_at, a.scheduled_at, a.created_at) DESC`,
    )
    .all() as Array<AnnouncementRow>

  const myReceipts = db
    .prepare('SELECT announcement_id, first_read_at, acked_at FROM announcement_receipts WHERE user_id = ?')
    .all(params.userId) as Array<{
    announcement_id: string
    first_read_at: string
    acked_at: string | null
  }>
  const myReceiptMap = new Map(
    myReceipts.map((r) => [
      r.announcement_id,
      { firstReadAt: r.first_read_at, ackedAt: r.acked_at },
    ]),
  )

  const receiptCounts = db
    .prepare(
      `SELECT announcement_id,
              COUNT(*) AS read_count,
              SUM(CASE WHEN acked_at IS NOT NULL THEN 1 ELSE 0 END) AS acked_count
       FROM announcement_receipts
       GROUP BY announcement_id`,
    )
    .all() as Array<{
    announcement_id: string
    read_count: number
    acked_count: number
  }>
  const receiptCountMap = new Map(
    receiptCounts.map((r) => [
      r.announcement_id,
      { readCount: r.read_count, ackedCount: r.acked_count },
    ]),
  )

  const commentCounts = db
    .prepare(
      'SELECT announcement_id, COUNT(*) AS comment_count FROM announcement_comments GROUP BY announcement_id',
    )
    .all() as Array<{ announcement_id: string; comment_count: number }>
  const commentCountMap = new Map(
    commentCounts.map((r) => [r.announcement_id, r.comment_count]),
  )

  const tab = params.tab ?? 'board'
  const statusFilter = params.status ?? 'all'
  const categoryId = params.categoryId?.trim() || ''
  const kw = params.keyword?.trim().toLowerCase() || ''

  let unreadRequiredCount = 0
  const items: Array<AnnouncementListItem> = []

  for (const row of rows) {
    const ann = mapAnnouncementRow(row)
    const canManage = params.isAdmin || ann.authorId === params.userId
    const inScope = isUserInAnnouncementScope({
      announcement: ann,
      userId: params.userId,
      userDepartmentIds: params.userDepartmentIds,
      allDepartments: params.allDepartments,
    })

    const myReceipt = myReceiptMap.get(ann.id) ?? {
      firstReadAt: null,
      ackedAt: null,
    }

    if (
      ann.status === 'published' &&
      ann.requireAck &&
      inScope &&
      !myReceipt.ackedAt
    ) {
      unreadRequiredCount += 1
    }

    // 权限过滤：非管理员/非作者只能看「已发布」或「已过期」且自己在范围内的公告
    if (tab === 'mine') {
      if (!canManage) continue
      if (!params.isAdmin && ann.authorId !== params.userId) continue
    } else {
      const visibleToReader =
        (ann.status === 'published' || ann.status === 'expired') && inScope
      if (!canManage && !visibleToReader) continue
    }

    // 状态过滤
    if (statusFilter === 'unread_required') {
      if (
        ann.status !== 'published' ||
        !ann.requireAck ||
        !inScope ||
        Boolean(myReceipt.ackedAt)
      ) {
        continue
      }
    } else if (statusFilter !== 'all') {
      if (ann.status !== statusFilter) continue
    }

    // 分类过滤
    if (categoryId && categoryId !== 'all' && ann.categoryId !== categoryId) {
      continue
    }

    // 关键词过滤
    if (kw) {
      const hay = `${ann.title} ${ann.summary} ${ann.contentMd} ${ann.authorName} ${ann.categoryName ?? ''}`.toLowerCase()
      if (!hay.includes(kw)) continue
    }

    const rc = receiptCountMap.get(ann.id) ?? { readCount: 0, ackedCount: 0 }
    const targetCount =
      ann.targetUserIds.length > 0
        ? ann.targetUserIds.length
        : Math.max(rc.readCount, ann.scopeUserIds.length)

    items.push({
      ...ann,
      myReceipt,
      stats: {
        targetCount,
        readCount: rc.readCount,
        ackedCount: rc.ackedCount,
        commentCount: commentCountMap.get(ann.id) ?? 0,
      },
      canManage,
    })
  }

  return { items, unreadRequiredCount }
}

export function getReceiptStats(announcementId: string): ReceiptStats | null {
  const ann = getAnnouncementById(announcementId)
  if (!ann) return null

  const db = getDb()
  const receipts = db
    .prepare(
      `SELECT announcement_id, user_id, user_name, user_avatar, first_read_at, acked_at
       FROM announcement_receipts
       WHERE announcement_id = ?
       ORDER BY COALESCE(acked_at, first_read_at) DESC`,
    )
    .all(announcementId) as Array<{
    announcement_id: string
    user_id: number
    user_name: string
    user_avatar: string | null
    first_read_at: string
    acked_at: string | null
  }>

  const receiptMap = new Map(receipts.map((r) => [r.user_id, r]))
  const ackedUsers: ReceiptStats['ackedUsers'] = []
  const readOnlyUsers: ReceiptStats['readOnlyUsers'] = []

  for (const r of receipts) {
    if (r.acked_at) {
      ackedUsers.push({
        userid: r.user_id,
        nickname: r.user_name || `用户#${r.user_id}`,
        avatar: r.user_avatar || undefined,
        firstReadAt: r.first_read_at,
        ackedAt: r.acked_at,
      })
    } else {
      readOnlyUsers.push({
        userid: r.user_id,
        nickname: r.user_name || `用户#${r.user_id}`,
        avatar: r.user_avatar || undefined,
        firstReadAt: r.first_read_at,
      })
    }
  }

  // 未读/未签收成员列表
  const unreadUsers: Array<UserLite> = []
  const seenTargets = new Set<number>()
  for (const u of ann.targetUsers) {
    if (seenTargets.has(u.userid)) continue
    seenTargets.add(u.userid)
    const rec = receiptMap.get(u.userid)
    const isCompleted = ann.requireAck ? Boolean(rec?.acked_at) : Boolean(rec)
    if (!isCompleted) {
      unreadUsers.push(u)
    }
  }
  for (const uid of ann.targetUserIds) {
    if (seenTargets.has(uid)) continue
    seenTargets.add(uid)
    const rec = receiptMap.get(uid)
    const isCompleted = ann.requireAck ? Boolean(rec?.acked_at) : Boolean(rec)
    if (!isCompleted) {
      unreadUsers.push({ userid: uid, nickname: `用户#${uid}` })
    }
  }

  const targetCount = Math.max(seenTargets.size, receipts.length)
  const completedCount = ann.requireAck ? ackedUsers.length : receipts.length
  const completionRate =
    targetCount > 0 ? Math.min(100, Math.round((completedCount / targetCount) * 100)) : 0

  const settings = getPluginSettings()
  const cooldownMs = settings.nudgeCooldownMinutes * 60_000
  let cooldownRemainingSeconds = 0
  if (ann.lastNudgeAt) {
    const elapsed = Date.now() - new Date(ann.lastNudgeAt).getTime()
    if (elapsed < cooldownMs) {
      cooldownRemainingSeconds = Math.ceil((cooldownMs - elapsed) / 1000)
    }
  }

  return {
    announcementId,
    requireAck: ann.requireAck,
    targetCount,
    readCount: receipts.length,
    ackedCount: ackedUsers.length,
    unreadCount: unreadUsers.length,
    completionRate,
    ackedUsers,
    readOnlyUsers,
    unreadUsers,
    lastNudgeAt: ann.lastNudgeAt,
    cooldownMinutes: settings.nudgeCooldownMinutes,
    cooldownRemainingSeconds,
  }
}

export function recordNudge(params: {
  announcementId: string
  operatorId: number
  operatorName: string
  targetCount: number
  sentCount: number
}): void {
  const db = getDb()
  const now = new Date().toISOString()
  const id = `ndg_${crypto.randomBytes(6).toString('hex')}`
  db.prepare(
    `INSERT INTO announcement_nudges (
      id, announcement_id, operator_id, operator_name, target_count, sent_count, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    params.announcementId,
    params.operatorId,
    params.operatorName,
    params.targetCount,
    params.sentCount,
    now,
  )
  db.prepare('UPDATE announcements SET last_nudge_at = ? WHERE id = ?').run(
    now,
    params.announcementId,
  )
}

export function listComments(announcementId: string): Array<CommentItem> {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT id, announcement_id, user_id, user_name, user_avatar, content, created_at
       FROM announcement_comments
       WHERE announcement_id = ?
       ORDER BY created_at ASC`,
    )
    .all(announcementId) as Array<{
    id: string
    announcement_id: string
    user_id: number
    user_name: string
    user_avatar: string | null
    content: string
    created_at: string
  }>
  return rows.map((r) => ({
    id: r.id,
    announcementId: r.announcement_id,
    userId: r.user_id,
    userName: r.user_name,
    userAvatar: r.user_avatar || undefined,
    content: r.content,
    createdAt: r.created_at,
  }))
}

export function createComment(params: {
  announcementId: string
  userId: number
  userName: string
  userAvatar?: string
  content: string
}): CommentItem {
  const db = getDb()
  const id = `cmt_${crypto.randomBytes(6).toString('hex')}`
  const now = new Date().toISOString()
  db.prepare(
    `INSERT INTO announcement_comments (
      id, announcement_id, user_id, user_name, user_avatar, content, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    params.announcementId,
    params.userId,
    params.userName,
    params.userAvatar ?? '',
    params.content.trim(),
    now,
  )
  return {
    id,
    announcementId: params.announcementId,
    userId: params.userId,
    userName: params.userName,
    userAvatar: params.userAvatar,
    content: params.content.trim(),
    createdAt: now,
  }
}

export function deleteComment(
  commentId: string,
  requesterId: number,
  isAdmin: boolean,
): { deleted: boolean; forbidden?: boolean } {
  const db = getDb()
  const row = db
    .prepare('SELECT user_id FROM announcement_comments WHERE id = ?')
    .get(commentId) as { user_id: number } | undefined
  if (!row) return { deleted: false }
  if (!isAdmin && row.user_id !== requesterId) {
    return { deleted: false, forbidden: true }
  }
  db.prepare('DELETE FROM announcement_comments WHERE id = ?').run(commentId)
  return { deleted: true }
}

/**
 * 公开只读公告查询：
 * - 严格仅允许 status = 'published' 且 public_enabled = 1 的公告；
 * - 绝不返回 targetUsers / receipts / comments 等内部数据。
 */
export function getPublicAnnouncementByToken(
  token: string,
): PublicAnnouncement | null {
  if (!token || !/^pub_[a-f0-9]{16}$/.test(token)) return null
  const db = getDb()
  const row = db
    .prepare(
      `SELECT a.*, c.name AS category_name, c.color AS category_color
       FROM announcements a
       LEFT JOIN categories c ON c.id = a.category_id
       WHERE a.public_token = ? AND a.public_enabled = 1 AND a.status = 'published'`,
    )
    .get(token) as AnnouncementRow | undefined
  if (!row) return null

  // 若已过有效期则不可公开访问
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    return null
  }

  const attachments = safeJson<Array<AttachmentRef>>(row.attachments_json, [])
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    contentMd: row.content_md,
    categoryName: row.category_name || '公告',
    categoryColor: row.category_color || '#84c56a',
    isPinned: row.is_pinned === 1,
    publishedAt: row.published_at,
    expiresAt: row.expires_at,
    authorName: row.author_name,
    attachments: attachments.map((att) => ({
      id: att.id,
      name: att.name,
      size: att.size,
      mimeType: att.mimeType,
      downloadUrl: `/apps/announcements/api/public/${encodeURIComponent(token)}/attachments/${encodeURIComponent(att.id)}`,
    })),
  }
}

export function listDueScheduledAnnouncements(nowIso: string): Array<Announcement> {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT a.*, c.name AS category_name, c.color AS category_color
       FROM announcements a
       LEFT JOIN categories c ON c.id = a.category_id
       WHERE a.status = 'scheduled' AND a.scheduled_at IS NOT NULL AND a.scheduled_at <= ?`,
    )
    .all(nowIso) as Array<AnnouncementRow>
  return rows.map(mapAnnouncementRow)
}

export function listExpiredPublishedAnnouncements(nowIso: string): Array<Announcement> {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT a.*, c.name AS category_name, c.color AS category_color
       FROM announcements a
       LEFT JOIN categories c ON c.id = a.category_id
       WHERE a.status = 'published' AND a.expires_at IS NOT NULL AND a.expires_at <= ?`,
    )
    .all(nowIso) as Array<AnnouncementRow>
  return rows.map(mapAnnouncementRow)
}
