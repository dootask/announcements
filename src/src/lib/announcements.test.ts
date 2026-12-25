import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resetDbForTesting, getDb } from '#/lib/db'
import {
  buildAnnouncementBotMarkdown,
  setBadgeSetterForTesting,
  setNotifySenderForTesting,
  setTokenVerifierForTesting,
} from '#/lib/dootask-server'
import {
  buildEmbedIframeCode,
  buildEmbedUrl,
  parseEmbedSearchParams,
} from '#/lib/embed'
import {
  handleAckAnnouncement,
  handleChangeStatus,
  handleCreateAnnouncement,
  handleCreateCategory,
  handleCreateComment,
  handleDeleteAnnouncement,
  handleGetAnnouncement,
  handleGetPublicAnnouncement,
  handleGetReceipts,
  handleListAnnouncements,
  handleNudgeUnread,
  handleUploadAttachment,
} from '#/lib/handlers/announcements'
import { renderMarkdownToSafeHtml } from '#/lib/markdown'
import {
  countUnreadRequiredForUser,
  createAnnouncement,
  getAnnouncementById,
  recordAck,
} from '#/lib/repo/announcements'
import { runScheduleCheck } from '#/lib/scheduler'
import { expandDepartmentIds, isUserInAnnouncementScope } from '#/lib/scope'
import { isDangerousFile } from '#/lib/uploads'

let tmpDir: string

function req(
  url: string,
  options?: { method?: string; token?: string; body?: unknown },
): Request {
  const headers = new Headers()
  if (options?.token) headers.set('Authorization', `Bearer ${options.token}`)
  if (options?.body !== undefined) headers.set('Content-Type', 'application/json')
  return new Request(url, {
    method: options?.method ?? 'GET',
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  })
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'announcements-test-'))
  process.env.ANNOUNCEMENTS_DB_PATH = path.join(tmpDir, 'test.db')
  process.env.ANNOUNCEMENTS_UPLOADS_DIR = path.join(tmpDir, 'uploads')
  process.env.ANNOUNCEMENTS_SKIP_SEED = 'true'
  process.env.ANNOUNCEMENTS_ADMIN_USER_IDS = '1'
  resetDbForTesting()
  getDb()

  setTokenVerifierForTesting(async (token) => {
    if (token === 'admin-token') {
      return {
        userid: 1,
        nickname: '管理员',
        email: 'admin@test.local',
        identity: ['admin'],
      }
    }
    if (token === 'alice-token') {
      return {
        userid: 2,
        nickname: 'Alice',
        email: 'alice@test.local',
        identity: [],
      }
    }
    if (token === 'bob-token') {
      return {
        userid: 3,
        nickname: 'Bob',
        email: 'bob@test.local',
        identity: [],
      }
    }
    return null
  })
})

afterEach(() => {
  setTokenVerifierForTesting(null)
  setNotifySenderForTesting(null)
  setBadgeSetterForTesting(null)
  resetDbForTesting()
  fs.rmSync(tmpDir, { recursive: true, force: true })
  delete process.env.ANNOUNCEMENTS_DB_PATH
  delete process.env.ANNOUNCEMENTS_UPLOADS_DIR
  delete process.env.ANNOUNCEMENTS_SKIP_SEED
  delete process.env.ANNOUNCEMENTS_ADMIN_USER_IDS
})

describe('组织树范围展开与受众匹配 (scope.ts)', () => {
  const depts = [
    { id: 10, parentId: 0 },
    { id: 11, parentId: 10 },
    { id: 12, parentId: 11 },
    { id: 20, parentId: 0 },
  ]

  it('开启含子部门时递归展开所有下级部门', () => {
    const expanded = expandDepartmentIds([10], depts, true)
    expect(expanded.sort((a, b) => a - b)).toEqual([10, 11, 12])
  })

  it('关闭含子部门时仅包含所选直属部门', () => {
    const expanded = expandDepartmentIds([10], depts, false)
    expect(expanded).toEqual([10])
  })

  it('正确判断全员、指定部门、指定成员与发布人可见范围', () => {
    expect(
      isUserInAnnouncementScope({
        announcement: {
          scopeType: 'departments',
          scopeDepartmentIds: [10],
          includeSubDepartments: true,
          scopeUserIds: [],
          authorId: 1,
        },
        userId: 5,
        userDepartmentIds: [12],
        allDepartments: depts,
      }),
    ).toBe(true)

    expect(
      isUserInAnnouncementScope({
        announcement: {
          scopeType: 'departments',
          scopeDepartmentIds: [10],
          includeSubDepartments: false,
          scopeUserIds: [],
          authorId: 1,
        },
        userId: 5,
        userDepartmentIds: [12],
        allDepartments: depts,
      }),
    ).toBe(false)

    expect(
      isUserInAnnouncementScope({
        announcement: {
          scopeType: 'users',
          scopeDepartmentIds: [],
          includeSubDepartments: true,
          scopeUserIds: [2],
          authorId: 1,
        },
        userId: 3,
      }),
    ).toBe(false)
  })
})

describe('必达回执、未读角标同步与一键催办冷却', () => {
  it('签收回执后未读必达计数归零并实时下推 setAppBadge', async () => {
    const badgeCalls: Array<{ userid: number; count: number; menuKey: string }> = []
    setBadgeSetterForTesting(async (userid, count, menuKey) => {
      badgeCalls.push({ userid, count, menuKey })
    })

    const ann = createAnnouncement({
      title: '必读安全制度',
      contentMd: '请全体成员阅读并确认',
      categoryId: 'cat_security',
      status: 'published',
      requireAck: true,
      scopeType: 'users',
      scopeUserIds: [2, 3],
      targetUserIds: [2, 3],
      targetUsers: [
        { userid: 2, nickname: 'Alice' },
        { userid: 3, nickname: 'Bob' },
      ],
      authorId: 1,
      authorName: '管理员',
    })

    expect(countUnreadRequiredForUser({ userId: 2 })).toBe(1)

    const ackRes = await handleAckAnnouncement(
      req(`http://localhost/apps/announcements/api/announcements/${ann.id}/ack`, {
        method: 'POST',
        token: 'alice-token',
      }),
      ann.id,
    )
    expect(ackRes.status).toBe(200)
    const ackData = (await ackRes.json()) as { unreadRequiredCount: number }
    expect(ackData.unreadRequiredCount).toBe(0)
    expect(badgeCalls).toContainEqual({ userid: 2, count: 0, menuKey: 'home' })
    expect(countUnreadRequiredForUser({ userId: 3 })).toBe(1)
  })

  it('一键催办仅推送未读成员，且冷却期内拦截重复催办', async () => {
    const sentTo: Array<{ userid: number; text: string }> = []
    setNotifySenderForTesting(async (userid, text) => {
      sentTo.push({ userid, text })
      return true
    })

    const ann = createAnnouncement({
      title: '季度合规必读',
      contentMd: '正文内容',
      categoryId: 'cat_policy',
      status: 'published',
      requireAck: true,
      scopeType: 'users',
      scopeUserIds: [2, 3],
      targetUserIds: [2, 3],
      targetUsers: [
        { userid: 2, nickname: 'Alice' },
        { userid: 3, nickname: 'Bob' },
      ],
      authorId: 1,
      authorName: '管理员',
    })

    // Alice 已签收，Bob 未读
    recordAck({ announcementId: ann.id, userId: 2, userName: 'Alice' })

    const first = await handleNudgeUnread(
      req(`http://localhost/apps/announcements/api/announcements/${ann.id}/nudge`, {
        method: 'POST',
        token: 'admin-token',
      }),
      ann.id,
    )
    expect(first.status).toBe(200)
    expect(sentTo.map((x) => x.userid)).toEqual([3])
    expect(sentTo[0].text).toContain('data-app-key="home"')
    expect(sentTo[0].text).toContain(`"announcementId":"${ann.id}"`)

    // 冷却期内第二次催办返回 429
    const second = await handleNudgeUnread(
      req(`http://localhost/apps/announcements/api/announcements/${ann.id}/nudge`, {
        method: 'POST',
        token: 'admin-token',
      }),
      ann.id,
    )
    expect(second.status).toBe(429)
    const errBody = (await second.json()) as { code: string }
    expect(errBody.code).toBe('NUDGE_COOLDOWN')
  })
})

describe('定时发布与有效期自动下线 (scheduler.ts)', () => {
  it('到点自动发布定时公告并推送通知与角标，到期自动下线并重算角标', async () => {
    const sent: Array<number> = []
    const badges: Array<{ userid: number; count: number }> = []
    setNotifySenderForTesting(async (uid) => {
      sent.push(uid)
      return true
    })
    setBadgeSetterForTesting(async (userid, count) => {
      badges.push({ userid, count })
    })

    const past = new Date(Date.now() - 60_000).toISOString()
    const future = new Date(Date.now() + 3600_000).toISOString()

    const scheduledAnn = createAnnouncement({
      title: '定时发版通知',
      contentMd: '将于今晚升级',
      categoryId: 'cat_release',
      status: 'scheduled',
      requireAck: true,
      scheduledAt: past,
      expiresAt: future,
      scopeType: 'users',
      scopeUserIds: [2],
      targetUserIds: [2],
      targetUsers: [{ userid: 2, nickname: 'Alice' }],
      authorId: 1,
      authorName: '管理员',
    })

    const expiringAnn = createAnnouncement({
      title: '即将过期通知',
      contentMd: '已到期',
      categoryId: 'cat_holiday',
      status: 'published',
      requireAck: true,
      expiresAt: past,
      scopeType: 'users',
      scopeUserIds: [3],
      targetUserIds: [3],
      targetUsers: [{ userid: 3, nickname: 'Bob' }],
      authorId: 1,
      authorName: '管理员',
    })

    const result = await runScheduleCheck(new Date())
    expect(result.publishedIds).toContain(scheduledAnn.id)
    expect(result.expiredIds).toContain(expiringAnn.id)
    expect(getAnnouncementById(scheduledAnn.id)?.status).toBe('published')
    expect(getAnnouncementById(expiringAnn.id)?.status).toBe('expired')
    expect(sent).toContain(2)
    expect(badges).toContainEqual({ userid: 2, count: 1 })
    expect(badges).toContainEqual({ userid: 3, count: 0 })
  })
})

describe('权限隔离与公开只读页安全边界', () => {
  it('非管理员无法新增分类、删除他人公告或查看他人已读统计', async () => {
    const ann = createAnnouncement({
      title: '仅指定人可见的内部通知',
      contentMd: '机密内容',
      categoryId: 'cat_policy',
      status: 'published',
      scopeType: 'users',
      scopeUserIds: [2],
      targetUserIds: [2],
      authorId: 1,
      authorName: '管理员',
    })

    // Bob 不在范围内，无法访问详情
    const bobGet = await handleGetAnnouncement(
      req(`http://localhost/apps/announcements/api/announcements/${ann.id}`, {
        token: 'bob-token',
      }),
      ann.id,
    )
    expect(bobGet.status).toBe(403)

    // Alice 在范围内但非作者/管理员，无法看已读统计明细或删除
    const aliceReceipts = await handleGetReceipts(
      req(`http://localhost/apps/announcements/api/announcements/${ann.id}/receipts`, {
        token: 'alice-token',
      }),
      ann.id,
    )
    expect(aliceReceipts.status).toBe(403)

    const aliceDel = await handleDeleteAnnouncement(
      req(`http://localhost/apps/announcements/api/announcements/${ann.id}`, {
        method: 'DELETE',
        token: 'alice-token',
      }),
      ann.id,
    )
    expect(aliceDel.status).toBe(403)

    const aliceCat = await handleCreateCategory(
      req('http://localhost/apps/announcements/api/categories', {
        method: 'POST',
        token: 'alice-token',
        body: { name: '非法分类' },
      }),
    )
    expect(aliceCat.status).toBe(403)
  })

  it('对外公开页免登录只读，绝不泄露内部已读名单与内部评论，撤回后立即失效', async () => {
    const ann = createAnnouncement({
      title: '对外开放通告',
      contentMd: '欢迎访问对外服务说明',
      categoryId: 'cat_release',
      status: 'published',
      requireAck: true,
      commentsEnabled: true,
      publicEnabled: true,
      scopeType: 'users',
      scopeUserIds: [2],
      targetUserIds: [2],
      targetUsers: [{ userid: 2, nickname: 'Alice' }],
      authorId: 1,
      authorName: '管理员',
    })

    recordAck({ announcementId: ann.id, userId: 2, userName: 'Alice' })
    await handleCreateComment(
      req(`http://localhost/apps/announcements/api/announcements/${ann.id}/comments`, {
        method: 'POST',
        token: 'alice-token',
        body: { content: '这是一条仅内部可见的评论' },
      }),
      ann.id,
    )

    const pubRes = await handleGetPublicAnnouncement(ann.publicToken!)
    expect(pubRes.status).toBe(200)
    const pubJson = (await pubRes.json()) as { announcement: Record<string, unknown> }
    expect(pubJson.announcement.title).toBe('对外开放通告')
    expect(pubJson.announcement).not.toHaveProperty('targetUsers')
    expect(pubJson.announcement).not.toHaveProperty('targetUserIds')
    expect(pubJson.announcement).not.toHaveProperty('comments')
    expect(pubJson.announcement).not.toHaveProperty('receiptStats')

    // 撤回后公开链接立即失效
    const revokeRes = await handleChangeStatus(
      req(`http://localhost/apps/announcements/api/announcements/${ann.id}/status`, {
        method: 'POST',
        token: 'admin-token',
        body: { action: 'revoke' },
      }),
      ann.id,
    )
    expect(revokeRes.status).toBe(200)

    const pubAfter = await handleGetPublicAnnouncement(ann.publicToken!)
    expect(pubAfter.status).toBe(404)
  })
})

describe('XSS 防护、附件安全、机器人卡片与 iframe 嵌入工具', () => {
  it('拦截 .html/.js/.svg/.php 等高危附件上传', async () => {
    expect(isDangerousFile('evil.html', 'text/html')).toBe(true)
    expect(isDangerousFile('evil.js', 'application/javascript')).toBe(true)
    expect(isDangerousFile('icon.svg', 'image/svg+xml')).toBe(true)
    expect(isDangerousFile('shell.php', 'application/x-httpd-php')).toBe(true)
    expect(isDangerousFile('report.pdf', 'application/pdf')).toBe(false)

    const fd = new FormData()
    fd.append(
      'file',
      new File(['<script>alert(1)</script>'], 'xss.html', {
        type: 'text/html',
      }),
    )
    const uploadRes = await handleUploadAttachment(
      new Request('http://localhost/apps/announcements/api/uploads', {
        method: 'POST',
        headers: { Authorization: 'Bearer admin-token' },
        body: fd,
      }),
    )
    expect(uploadRes.status).toBe(400)
  })

  it('Markdown 渲染严格转义原始 HTML 与 javascript: 协议', () => {
    const html = renderMarkdownToSafeHtml(
      '**<script>alert(1)</script>** [click](javascript:alert(2)) [ok](https://example.com)',
    )
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('https://example.com')
  })

  it('iframe 嵌入代码携带匹配 color-scheme 且正确解析 embed 参数', () => {
    const url = buildEmbedUrl('https://work.example.com', 'pub_1234', {
      hideHeader: true,
      theme: 'dark',
      lang: 'en',
    })
    expect(url).toBe(
      'https://work.example.com/apps/announcements/p/pub_1234?embed=1&hideHeader=1&theme=dark&lang=en',
    )
    const code = buildEmbedIframeCode('https://work.example.com', 'pub_1234', {
      hideHeader: true,
      theme: 'dark',
    })
    expect(code).toContain('color-scheme:dark;')
    expect(parseEmbedSearchParams('?embed=1&hideHeader=1&theme=light&lang=zh-TW')).toEqual({
      embed: true,
      hideHeader: true,
      theme: 'light',
      lang: 'zh',
    })
  })

  it('通过 API 创建公告并按置顶优先顺序返回列表，且机器人卡片包含深链', async () => {
    const res1 = await handleCreateAnnouncement(
      req('http://localhost/apps/announcements/api/announcements', {
        method: 'POST',
        token: 'admin-token',
        body: {
          title: '普通公告',
          contentMd: '普通内容',
          categoryId: 'cat_hr',
          status: 'published',
          isPinned: false,
          scopeType: 'all',
        },
      }),
    )
    expect(res1.status).toBe(201)

    const res2 = await handleCreateAnnouncement(
      req('http://localhost/apps/announcements/api/announcements', {
        method: 'POST',
        token: 'admin-token',
        body: {
          title: '置顶公告',
          contentMd: '置顶内容',
          categoryId: 'cat_policy',
          status: 'published',
          isPinned: true,
          scopeType: 'all',
        },
      }),
    )
    expect(res2.status).toBe(201)

    const listRes = await handleListAnnouncements(
      req('http://localhost/apps/announcements/api/announcements', {
        token: 'alice-token',
      }),
    )
    expect(listRes.status).toBe(200)
    const listData = (await listRes.json()) as { items: Array<{ title: string }> }
    expect(listData.items[0].title).toBe('置顶公告')

    const ann = getAnnouncementById(
      ((await res2.json()) as { announcement: { id: string } }).announcement.id,
    )!
    const card = buildAnnouncementBotMarkdown({ announcement: ann, kind: 'publish' })
    expect(card).toContain('**【企业公告】置顶公告**')
    expect(card).toContain('data-app-key="home"')
  })
})
