import { z } from 'zod'
import {
  badRequest,
  forbidden,
  notFound,
  readJson,
  requireUser,
  tokenFrom,
} from '#/lib/auth'
import {
  buildAnnouncementBotMarkdown,
  dispatchAnnouncementPublishEffects,
  ensureBot,
  listContactsDepartments,
  listUserDepartmentIds,
  notifyUser,
  resolveTargetUsersForScope,
  syncBadgesForUsers,
  syncUserBadge,
} from '#/lib/dootask-server'
import {
  createAnnouncement,
  createComment,
  deleteAnnouncement,
  deleteComment,
  getAnnouncementById,
  getPublicAnnouncementByToken,
  getReceiptForUser,
  getReceiptStats,
  listAnnouncementsForUser,
  listComments,
  recordAck,
  recordNudge,
  recordRead,
  updateAnnouncement,
} from '#/lib/repo/announcements'
import {
  createCategory,
  deleteCategory,
  getCategory,
  listCategories,
  updateCategory,
} from '#/lib/repo/categories'
import { getPluginSettings, savePluginSettings } from '#/lib/repo/settings'
import { isUserInAnnouncementScope } from '#/lib/scope'
import {
  createShortDownloadToken,
  getUploadedFileRecord,
  readUploadedFileBuffer,
  resolveShortDownloadToken,
  saveUploadedAttachment,
} from '#/lib/uploads'

const VERSION = process.env.ANNOUNCEMENTS_VERSION || '0.1.0'

const attachmentSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(200),
  size: z.number().int().nonnegative(),
  mimeType: z.string().max(150),
  url: z.string().min(1).max(500),
})

const userLiteSchema = z.object({
  userid: z.number().int().positive(),
  nickname: z.string().min(1).max(120),
  email: z.string().optional(),
  avatar: z.string().optional(),
})

const createAnnouncementSchema = z.object({
  title: z.string().trim().min(1, '公告标题不能为空').max(200),
  summary: z.string().max(400).optional(),
  contentMd: z.string().min(1, '公告正文不能为空').max(100_000),
  categoryId: z.string().min(1),
  status: z.enum(['draft', 'scheduled', 'published']).default('draft'),
  isPinned: z.boolean().optional(),
  requireAck: z.boolean().optional(),
  watermarkEnabled: z.boolean().optional(),
  commentsEnabled: z.boolean().optional(),
  scopeType: z.enum(['all', 'departments', 'users']).default('all'),
  scopeDepartmentIds: z.array(z.number().int().positive()).optional(),
  scopeDepartmentNames: z.array(z.string()).optional(),
  includeSubDepartments: z.boolean().optional(),
  scopeUserIds: z.array(z.number().int().positive()).optional(),
  scopeUsers: z.array(userLiteSchema).optional(),
  scheduledAt: z.string().nullable().optional(),
  expiresAt: z.string().nullable().optional(),
  publicEnabled: z.boolean().optional(),
  attachments: z.array(attachmentSchema).optional(),
})

const updateAnnouncementSchema = createAnnouncementSchema.partial()

function parseIsoOrNull(raw: string | null | undefined): string | null | undefined {
  if (raw === undefined) return undefined
  if (raw === null || raw.trim() === '') return null
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return undefined
  return d.toISOString()
}

export async function handleGetMe(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user
  const token = tokenFrom(request)

  // 后台静默预热机器人，不阻塞首屏
  if (token) {
    void ensureBot(token).catch(() => {})
  }

  const [userDeptIds, allDepts] = token
    ? await Promise.all([
        listUserDepartmentIds(token),
        listContactsDepartments(token),
      ])
    : [[], []]

  const unreadRequiredCount = await syncUserBadge({
    userId: user.userid,
    userDepartmentIds: userDeptIds,
    allDepartments: allDepts,
  })

  return Response.json({
    user,
    unreadRequiredCount,
    version: VERSION,
    settings: getPluginSettings(),
  })
}

export async function handleListDepartments(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user
  const token = tokenFrom(request)
  const departments = await listContactsDepartments(token)
  return Response.json({ departments })
}

export async function handleListCategories(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user
  return Response.json({ categories: listCategories() })
}

export async function handleCreateCategory(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user
  if (!user.isAdmin) return forbidden('仅管理员可新增分类')

  const body = await readJson<{ name?: string; color?: string; sortOrder?: number }>(
    request,
  )
  if (!body?.name?.trim()) return badRequest('分类名称不能为空')

  try {
    const category = createCategory({
      name: body.name,
      color: body.color,
      sortOrder: body.sortOrder,
    })
    return Response.json({ category }, { status: 201 })
  } catch (e) {
    return badRequest((e as Error).message)
  }
}

export async function handleUpdateCategory(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user
  if (!user.isAdmin) return forbidden('仅管理员可修改分类')

  const body = await readJson<{ name?: string; color?: string; sortOrder?: number }>(
    request,
  )
  if (!body) return badRequest('无效的请求体')

  try {
    const updated = updateCategory(id, body)
    if (!updated) return notFound('分类不存在')
    return Response.json({ category: updated })
  } catch (e) {
    return badRequest((e as Error).message)
  }
}

export async function handleDeleteCategory(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user
  if (!user.isAdmin) return forbidden('仅管理员可删除分类')

  const res = deleteCategory(id)
  if (!res.deleted) return badRequest(res.error || '删除失败')
  return Response.json({ ok: true })
}

export async function handleGetSettings(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user
  return Response.json({ settings: getPluginSettings() })
}

export async function handleUpdateSettings(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user
  if (!user.isAdmin) return forbidden('仅管理员可修改全局设置')

  const body = await readJson<{
    nudgeCooldownMinutes?: number
    defaultWatermark?: boolean
    defaultCommentsEnabled?: boolean
  }>(request)
  if (!body) return badRequest('无效的请求体')

  const settings = savePluginSettings(body)
  return Response.json({ settings })
}

export async function handleListAnnouncements(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user
  const token = tokenFrom(request)

  const url = new URL(request.url)
  const tab = url.searchParams.get('tab') === 'mine' ? 'mine' : 'board'
  const status = url.searchParams.get('status') || 'all'
  const categoryId = url.searchParams.get('categoryId') || undefined
  const keyword = url.searchParams.get('keyword') || undefined

  const [userDeptIds, allDepts] = token
    ? await Promise.all([
        listUserDepartmentIds(token),
        listContactsDepartments(token),
      ])
    : [[], []]

  const result = listAnnouncementsForUser({
    userId: user.userid,
    isAdmin: user.isAdmin,
    userDepartmentIds: userDeptIds,
    allDepartments: allDepts,
    tab,
    status,
    categoryId,
    keyword,
  })

  return Response.json(result)
}

export async function handleCreateAnnouncement(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user
  const token = tokenFrom(request)

  const raw = await readJson(request)
  if (!raw) return badRequest('无效的 JSON 请求体')

  const parsed = createAnnouncementSchema.safeParse(raw)
  if (!parsed.success) {
    return badRequest('参数校验失败', 'VALIDATION_ERROR', parsed.error.flatten())
  }
  const data = parsed.data

  if (!getCategory(data.categoryId)) {
    return badRequest('所选公告分类不存在')
  }

  const scheduledAt = parseIsoOrNull(data.scheduledAt)
  const expiresAt = parseIsoOrNull(data.expiresAt)
  if (data.status === 'scheduled' && !scheduledAt) {
    return badRequest('定时发布必须设置有效的发布时间')
  }
  if (
    scheduledAt &&
    expiresAt &&
    new Date(expiresAt).getTime() <= new Date(scheduledAt).getTime()
  ) {
    return badRequest('有效期截止时间必须晚于定时发布时间')
  }

  if (
    data.scopeType === 'departments' &&
    (!data.scopeDepartmentIds || data.scopeDepartmentIds.length === 0)
  ) {
    return badRequest('按部门下发时至少选择一个部门')
  }
  if (
    data.scopeType === 'users' &&
    (!data.scopeUserIds || data.scopeUserIds.length === 0)
  ) {
    return badRequest('按成员下发时至少选择一位成员')
  }

  const targetUsers = await resolveTargetUsersForScope({
    token,
    scopeType: data.scopeType,
    scopeDepartmentIds: data.scopeDepartmentIds ?? [],
    includeSubDepartments: data.includeSubDepartments ?? true,
    scopeUserIds: data.scopeUserIds ?? [],
    scopeUsers: data.scopeUsers,
    fallbackAuthor: user,
  })

  const announcement = createAnnouncement({
    ...data,
    scheduledAt: scheduledAt ?? null,
    expiresAt: expiresAt ?? null,
    targetUsers,
    targetUserIds: targetUsers.map((u) => u.userid),
    authorId: user.userid,
    authorName: user.nickname,
    authorAvatar: user.avatar,
  })

  if (announcement.status === 'published') {
    await dispatchAnnouncementPublishEffects({
      announcement,
      operatorToken: token,
    }).catch(() => {})
  }

  return Response.json({ announcement }, { status: 201 })
}

export async function handleGetAnnouncement(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user
  const token = tokenFrom(request)

  const ann = getAnnouncementById(id)
  if (!ann) return notFound('公告不存在')

  const canManage = user.isAdmin || ann.authorId === user.userid
  const [userDeptIds, allDepts] = token
    ? await Promise.all([
        listUserDepartmentIds(token),
        listContactsDepartments(token),
      ])
    : [[], []]

  const inScope = isUserInAnnouncementScope({
    announcement: ann,
    userId: user.userid,
    userDepartmentIds: userDeptIds,
    allDepartments: allDepts,
  })

  if (!canManage) {
    if ((ann.status !== 'published' && ann.status !== 'expired') || !inScope) {
      return forbidden('无权查看此公告')
    }
  }

  let myReceipt = getReceiptForUser(ann.id, user.userid)
  if (ann.status === 'published' && inScope) {
    myReceipt = recordRead({
      announcementId: ann.id,
      userId: user.userid,
      userName: user.nickname,
      userAvatar: user.avatar,
    })
  }

  const comments = listComments(ann.id)
  const receiptStats = canManage ? getReceiptStats(ann.id) : null

  return Response.json({
    announcement: getAnnouncementById(ann.id) ?? ann,
    myReceipt: myReceipt
      ? { firstReadAt: myReceipt.firstReadAt, ackedAt: myReceipt.ackedAt }
      : { firstReadAt: null, ackedAt: null },
    comments,
    receiptStats,
    canManage,
  })
}

export async function handleUpdateAnnouncement(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user
  const token = tokenFrom(request)

  const existing = getAnnouncementById(id)
  if (!existing) return notFound('公告不存在')
  if (!user.isAdmin && existing.authorId !== user.userid) {
    return forbidden('仅公告发布人或管理员可编辑')
  }

  const raw = await readJson(request)
  if (!raw) return badRequest('无效的 JSON 请求体')

  const parsed = updateAnnouncementSchema.safeParse(raw)
  if (!parsed.success) {
    return badRequest('参数校验失败', 'VALIDATION_ERROR', parsed.error.flatten())
  }
  const data = parsed.data

  if (data.categoryId && !getCategory(data.categoryId)) {
    return badRequest('所选公告分类不存在')
  }

  const nextScopeType = data.scopeType ?? existing.scopeType
  const nextDeptIds = data.scopeDepartmentIds ?? existing.scopeDepartmentIds
  const nextIncludeSub = data.includeSubDepartments ?? existing.includeSubDepartments
  const nextUserIds = data.scopeUserIds ?? existing.scopeUserIds
  const nextUsers = data.scopeUsers ?? existing.scopeUsers

  let targetUsers = existing.targetUsers
  let targetUserIds = existing.targetUserIds
  const scopeChanged =
    data.scopeType !== undefined ||
    data.scopeDepartmentIds !== undefined ||
    data.includeSubDepartments !== undefined ||
    data.scopeUserIds !== undefined ||
    data.scopeUsers !== undefined

  if (scopeChanged) {
    targetUsers = await resolveTargetUsersForScope({
      token,
      scopeType: nextScopeType,
      scopeDepartmentIds: nextDeptIds,
      includeSubDepartments: nextIncludeSub,
      scopeUserIds: nextUserIds,
      scopeUsers: nextUsers,
      fallbackAuthor: user,
    })
    targetUserIds = targetUsers.map((u) => u.userid)
  }

  const scheduledAt = parseIsoOrNull(data.scheduledAt)
  const expiresAt = parseIsoOrNull(data.expiresAt)
  const transitioningToPublished =
    data.status === 'published' && existing.status !== 'published'

  const updated = updateAnnouncement(id, {
    ...data,
    scheduledAt,
    expiresAt,
    publishedAt: transitioningToPublished
      ? new Date().toISOString()
      : existing.publishedAt,
    targetUsers,
    targetUserIds,
  })

  if (!updated) return notFound('公告不存在')

  if (transitioningToPublished) {
    await dispatchAnnouncementPublishEffects({
      announcement: updated,
      operatorToken: token,
    }).catch(() => {})
  }

  return Response.json({ announcement: updated })
}

export async function handleDeleteAnnouncement(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const existing = getAnnouncementById(id)
  if (!existing) return notFound('公告不存在')
  if (!user.isAdmin && existing.authorId !== user.userid) {
    return forbidden('仅公告发布人或管理员可删除')
  }

  const affectedUsers = existing.requireAck ? existing.targetUserIds : []
  deleteAnnouncement(id)

  if (affectedUsers.length > 0) {
    await syncBadgesForUsers(affectedUsers).catch(() => {})
  }

  return Response.json({ ok: true })
}

export async function handleChangeStatus(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user
  const token = tokenFrom(request)

  const existing = getAnnouncementById(id)
  if (!existing) return notFound('公告不存在')
  if (!user.isAdmin && existing.authorId !== user.userid) {
    return forbidden('仅公告发布人或管理员可变更公告状态')
  }

  const body = await readJson<{ action?: string }>(request)
  const action = body?.action
  if (action !== 'publish' && action !== 'revoke' && action !== 'archive') {
    return badRequest('action 必须为 publish / revoke / archive')
  }

  const now = new Date().toISOString()
  let updated = existing

  if (action === 'publish') {
    const targetUsers = await resolveTargetUsersForScope({
      token,
      scopeType: existing.scopeType,
      scopeDepartmentIds: existing.scopeDepartmentIds,
      includeSubDepartments: existing.includeSubDepartments,
      scopeUserIds: existing.scopeUserIds,
      scopeUsers: existing.scopeUsers,
      fallbackAuthor: user,
    })
    updated = updateAnnouncement(id, {
      status: 'published',
      publishedAt: now,
      revokedAt: null,
      targetUsers,
      targetUserIds: targetUsers.map((u) => u.userid),
    })!
    await dispatchAnnouncementPublishEffects({
      announcement: updated,
      operatorToken: token,
    }).catch(() => {})
  } else if (action === 'revoke') {
    updated = updateAnnouncement(id, {
      status: 'revoked',
      revokedAt: now,
      publicEnabled: false,
    })!
    if (existing.requireAck && existing.targetUserIds.length > 0) {
      await syncBadgesForUsers(existing.targetUserIds).catch(() => {})
    }
  } else if (action === 'archive') {
    updated = updateAnnouncement(id, {
      status: 'archived',
      isPinned: false,
    })!
    if (existing.requireAck && existing.targetUserIds.length > 0) {
      await syncBadgesForUsers(existing.targetUserIds).catch(() => {})
    }
  }

  return Response.json({ announcement: updated })
}

export async function handleAckAnnouncement(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user
  const token = tokenFrom(request)

  const ann = getAnnouncementById(id)
  if (!ann) return notFound('公告不存在')
  if (ann.status !== 'published') {
    return badRequest('仅已发布的公告支持签收回执')
  }

  const [userDeptIds, allDepts] = token
    ? await Promise.all([
        listUserDepartmentIds(token),
        listContactsDepartments(token),
      ])
    : [[], []]

  const inScope =
    user.isAdmin ||
    isUserInAnnouncementScope({
      announcement: ann,
      userId: user.userid,
      userDepartmentIds: userDeptIds,
      allDepartments: allDepts,
    })
  if (!inScope) return forbidden('您不在该公告的接收范围内')

  const receipt = recordAck({
    announcementId: ann.id,
    userId: user.userid,
    userName: user.nickname,
    userAvatar: user.avatar,
  })

  // 实时重算并下推当前用户菜单角标
  const unreadRequiredCount = await syncUserBadge({
    userId: user.userid,
    userDepartmentIds: userDeptIds,
    allDepartments: allDepts,
  })

  return Response.json({
    receipt,
    unreadRequiredCount,
  })
}

export async function handleGetReceipts(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const ann = getAnnouncementById(id)
  if (!ann) return notFound('公告不存在')
  if (!user.isAdmin && ann.authorId !== user.userid) {
    return forbidden('仅公告发布人或管理员可查看已读/未读统计明细')
  }

  const stats = getReceiptStats(id)
  if (!stats) return notFound('公告不存在')
  return Response.json({ stats })
}

export async function handleNudgeUnread(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user
  const token = tokenFrom(request)

  const ann = getAnnouncementById(id)
  if (!ann) return notFound('公告不存在')
  if (!user.isAdmin && ann.authorId !== user.userid) {
    return forbidden('仅公告发布人或管理员可一键催办')
  }
  if (ann.status !== 'published') {
    return badRequest('仅已发布的公告支持催办')
  }

  const stats = getReceiptStats(id)
  if (!stats) return notFound('公告不存在')

  if (stats.cooldownRemainingSeconds > 0) {
    const mins = Math.ceil(stats.cooldownRemainingSeconds / 60)
    return Response.json(
      {
        error: `催办冷却中，请 ${mins} 分钟后再试`,
        code: 'NUDGE_COOLDOWN',
        cooldownRemainingSeconds: stats.cooldownRemainingSeconds,
      },
      { status: 429 },
    )
  }

  if (stats.unreadUsers.length === 0) {
    return badRequest('当前已无未读成员，无需催办', 'NO_UNREAD_USERS')
  }

  const text = buildAnnouncementBotMarkdown({
    announcement: ann,
    kind: 'nudge',
  })

  let sentCount = 0
  for (const target of stats.unreadUsers.slice(0, 200)) {
    const ok = await notifyUser(target.userid, text, token).catch(() => false)
    if (ok) sentCount += 1
  }

  recordNudge({
    announcementId: ann.id,
    operatorId: user.userid,
    operatorName: user.nickname,
    targetCount: stats.unreadUsers.length,
    sentCount,
  })

  return Response.json({
    ok: true,
    targetCount: stats.unreadUsers.length,
    sentCount,
    stats: getReceiptStats(id),
  })
}

export async function handleCreateComment(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const ann = getAnnouncementById(id)
  if (!ann) return notFound('公告不存在')
  if (!ann.commentsEnabled) {
    return forbidden('该公告已关闭评论互动')
  }
  if (ann.status !== 'published') {
    return badRequest('仅已发布的公告支持评论')
  }

  const body = await readJson<{ content?: string }>(request)
  const content = body?.content?.trim()
  if (!content) return badRequest('评论内容不能为空')
  if (content.length > 2000) return badRequest('评论内容不能超过 2000 字')

  const comment = createComment({
    announcementId: ann.id,
    userId: user.userid,
    userName: user.nickname,
    userAvatar: user.avatar,
    content,
  })
  return Response.json({ comment }, { status: 201 })
}

export async function handleDeleteComment(
  request: Request,
  _announcementId: string,
  commentId: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const res = deleteComment(commentId, user.userid, user.isAdmin)
  if (res.forbidden) return forbidden('仅评论本人或管理员可删除评论')
  if (!res.deleted) return notFound('评论不存在')
  return Response.json({ ok: true })
}

export async function handleUploadAttachment(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return badRequest('请使用 multipart/form-data 上传附件')
  }

  const file = formData.get('file')
  if (!(file instanceof File)) {
    return badRequest('未找到上传文件字段 file')
  }

  try {
    const attachment = await saveUploadedAttachment({
      file,
      uploaderId: user.userid,
    })
    return Response.json({ attachment }, { status: 201 })
  } catch (e) {
    return badRequest((e as Error).message, 'UPLOAD_REJECTED')
  }
}

export async function handleSignDownload(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const body = await readJson<{ fileId?: string }>(request)
  if (!body?.fileId) return badRequest('缺少 fileId')
  const record = getUploadedFileRecord(body.fileId)
  if (!record) return notFound('附件不存在')

  const token = createShortDownloadToken(record.id)
  return Response.json({
    url: `/apps/announcements/api/downloads/${token}`,
    filename: record.original_name,
  })
}

export async function handleDownloadByShortToken(token: string): Promise<Response> {
  const fileId = resolveShortDownloadToken(token)
  if (!fileId) return notFound('下载链接已失效，请重试')

  const record = getUploadedFileRecord(fileId)
  if (!record) return notFound('附件不存在')

  const buf = readUploadedFileBuffer(record)
  if (!buf) return notFound('附件文件已丢失')

  const encodedName = encodeURIComponent(record.original_name)
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      'Content-Type': record.mime_type || 'application/octet-stream',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodedName}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=60',
    },
  })
}

export async function handleGetPublicAnnouncement(
  publicToken: string,
): Promise<Response> {
  const announcement = getPublicAnnouncementByToken(publicToken)
  if (!announcement) {
    return notFound('该公开公告不存在、已关闭分享或已过期', 'PUBLIC_NOT_FOUND')
  }
  return Response.json({ announcement })
}

export async function handleDownloadPublicAttachment(
  publicToken: string,
  fileId: string,
): Promise<Response> {
  const announcement = getPublicAnnouncementByToken(publicToken)
  if (!announcement) {
    return notFound('该公开公告不存在或已关闭分享')
  }
  const bound = announcement.attachments.find((a) => a.id === fileId)
  if (!bound) {
    return forbidden('该附件未绑定到当前公开公告')
  }
  const record = getUploadedFileRecord(fileId)
  if (!record) return notFound('附件不存在')
  const buf = readUploadedFileBuffer(record)
  if (!buf) return notFound('附件文件已丢失')

  const encodedName = encodeURIComponent(record.original_name)
  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      'Content-Type': record.mime_type || 'application/octet-stream',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodedName}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=300',
    },
  })
}
