import { countUnreadRequiredForUser } from '#/lib/repo/announcements'
import { getBotConfig, setBotConfig } from '#/lib/repo/settings'
import { dedupeUsers, expandDepartmentIds } from '#/lib/scope'
import type { Announcement, DepartmentLite, ScopeType, UserLite } from '#/lib/types'

const TOKEN_TTL_MS = 60_000
const DEFAULT_BOT_NAME = '企业公告助手'

function serverUrl(): string {
  return (process.env.DOOTASK_SERVER || 'http://nginx').replace(/\/+$/, '')
}

function appId(): string {
  return process.env.DOOTASK_APP_ID || 'announcements'
}

export function normalizeAvatar(raw?: string): string | undefined {
  if (!raw) return undefined
  let s = raw.trim()
  if (!s) return undefined
  s = s.replace(/^\{\{RemoteURL\}\}\/?/, '/')
  const origin = serverUrl().replace(/\/+$/, '')
  if (origin && s.startsWith(origin)) s = s.slice(origin.length)
  s = s.replace(/^https?:\/\/(nginx|localhost|127\.0\.0\.1)(:\d+)?/i, '')
  return s || undefined
}

type DTClient = {
  get: <T = unknown>(api: string, params?: unknown) => Promise<T>
  post: <T = unknown>(api: string, body?: unknown) => Promise<T>
  sendBotMessage: <T = unknown>(message: {
    userid: number
    text: string
    bot_type?: string
    bot_name?: string
    silence?: boolean
  }) => Promise<T>
  setAppBadge: (
    userid: number,
    options: { count?: number; dot?: boolean; menuKey?: string },
  ) => Promise<unknown>
  getUserBasic: (userid: number) => Promise<{
    userid: number
    nickname?: string
    email?: string
    userimg?: string
  }>
  getUserInfo: (noCache?: boolean) => Promise<{
    userid: number
    identity?: Array<string>
    nickname?: string
    email?: string
    userimg?: string
  }>
}

async function makeClient(
  token: string,
  extra?: { appid?: string; secret?: string },
): Promise<DTClient | null> {
  try {
    const mod = await import('@dootask/tools')
    const Ctor = (
      mod as unknown as { DooTaskClient: new (o: unknown) => DTClient }
    ).DooTaskClient
    return new Ctor({
      token,
      server: serverUrl(),
      timeoutMs: 8000,
      ...(extra ?? {}),
    })
  } catch {
    return null
  }
}

export interface VerifiedUser {
  userid: number
  nickname: string
  email?: string
  avatar?: string
  identity: Array<string>
}

interface ServerState {
  tokenCache: Map<string, { value: VerifiedUser; expiresAt: number }>
  customTokenVerifier: ((token: string) => Promise<VerifiedUser | null>) | null
  customNotifySender:
    | ((userid: number, text: string, operatorToken: string | null) => Promise<boolean>)
    | null
  customBadgeSetter:
    | ((userid: number, count: number, menuKey: string) => Promise<void>)
    | null
}

const SERVER_STATE_KEY = Symbol.for('announcements.server-state')

function serverState(): ServerState {
  const g = globalThis as unknown as Record<symbol, ServerState | undefined>
  return (g[SERVER_STATE_KEY] ??= {
    tokenCache: new Map(),
    customTokenVerifier: null,
    customNotifySender: null,
    customBadgeSetter: null,
  })
}

export function setTokenVerifierForTesting(
  fn: ((token: string) => Promise<VerifiedUser | null>) | null,
): void {
  const s = serverState()
  s.customTokenVerifier = fn
  s.tokenCache.clear()
}

export function setNotifySenderForTesting(
  fn:
    | ((userid: number, text: string, operatorToken: string | null) => Promise<boolean>)
    | null,
): void {
  serverState().customNotifySender = fn
}

export function setBadgeSetterForTesting(
  fn: ((userid: number, count: number, menuKey: string) => Promise<void>) | null,
): void {
  serverState().customBadgeSetter = fn
}

export async function verifyUserToken(
  token: string | null,
): Promise<VerifiedUser | null> {
  if (!token) return null
  const s = serverState()
  if (s.customTokenVerifier) {
    return s.customTokenVerifier(token)
  }

  const now = Date.now()
  const hit = s.tokenCache.get(token)
  if (hit && hit.expiresAt > now) {
    return hit.value
  }

  try {
    const client = await makeClient(token)
    if (!client) return null
    const info = await client.getUserInfo(true)
    const userid = Number(info.userid)
    if (!Number.isFinite(userid) || userid <= 0) return null

    const value: VerifiedUser = {
      userid,
      nickname: info.nickname?.trim() || `用户#${userid}`,
      email: info.email || undefined,
      avatar: normalizeAvatar(info.userimg),
      identity: Array.isArray(info.identity) ? info.identity : [],
    }
    s.tokenCache.set(token, { value, expiresAt: now + TOKEN_TTL_MS })
    return value
  } catch {
    return null
  }
}

/** 获取通讯录部门树（带 /api/ 前缀，兼容深度优先与 children 结构） */
export async function listContactsDepartments(
  token: string | null,
): Promise<Array<DepartmentLite>> {
  if (!token) {
    if (process.env.NODE_ENV !== 'production') {
      return [
        { id: 10, name: '研发中心', parentId: 0, ownerUserId: 1, level: 0, memberCount: 2, totalCount: 5 },
        { id: 11, name: '前端工程组', parentId: 10, ownerUserId: 2, level: 1, memberCount: 3, totalCount: 3 },
        { id: 20, name: '产品与设计部', parentId: 0, ownerUserId: 3, level: 0, memberCount: 2, totalCount: 2 },
        { id: 30, name: '行政与合规部', parentId: 0, ownerUserId: 1, level: 0, memberCount: 2, totalCount: 2 },
      ]
    }
    return []
  }

  try {
    const client = await makeClient(token)
    if (!client) return []
    type RawDept = {
      id?: number
      name?: string
      parent_id?: number
      owner_userid?: number
      level?: number
      member_count?: number
      total_count?: number
      children?: Array<RawDept>
    }
    const res = await client.get<{
      departments?: Array<RawDept>
      data?: { departments?: Array<RawDept> } | Array<RawDept>
    }>('/api/contacts/departments')

    const roots: Array<RawDept> = Array.isArray(res?.departments)
      ? res.departments
      : Array.isArray((res?.data as { departments?: Array<RawDept> } | undefined)?.departments)
        ? (res.data as { departments: Array<RawDept> }).departments
        : Array.isArray(res?.data)
          ? (res.data as Array<RawDept>)
          : []

    const flat: Array<DepartmentLite> = []
    const walk = (nodes: Array<RawDept>, depth = 0) => {
      for (const n of nodes) {
        if (Number(n.id) > 0) {
          flat.push({
            id: Number(n.id),
            name: String(n.name || '').trim(),
            parentId: Number(n.parent_id) || 0,
            ownerUserId: Number(n.owner_userid) || 0,
            level: typeof n.level === 'number' ? n.level : depth,
            memberCount: Number(n.member_count) || 0,
            totalCount: Number(n.total_count) || 0,
          })
        }
        if (Array.isArray(n.children) && n.children.length > 0) {
          walk(n.children, depth + 1)
        }
      }
    }
    walk(roots)
    return flat
  } catch (e) {
    console.error('[announcements] listContactsDepartments failed:', (e as Error).message)
    return []
  }
}

/** 获取当前用户所属部门 ID 列表（带 /api/ 前缀） */
export async function listUserDepartmentIds(
  token: string | null,
): Promise<Array<number>> {
  if (!token) return []
  try {
    const client = await makeClient(token)
    if (!client) return []
    const res = await client.get<
      | Array<{ id?: number }>
      | { data?: Array<{ id?: number }> }
    >('/api/users/info/departments')
    const raw = Array.isArray(res)
      ? res
      : Array.isArray(res?.data)
        ? res.data
        : []
    return raw
      .map((d) => Number(d.id))
      .filter((id) => Number.isInteger(id) && id > 0)
  } catch {
    return []
  }
}

type RawSearchUser = {
  userid?: number
  nickname?: string
  email?: string
  userimg?: string
}

async function searchUsersPaginated(
  client: DTClient,
  departmentIds?: Array<number>,
): Promise<Array<UserLite>> {
  const collected: Array<UserLite> = []
  const maxPages = 10
  for (let page = 1; page <= maxPages; page += 1) {
    const params: Record<string, unknown> = {
      page,
      pagesize: 100,
      'keys[bot]': 0,
      'keys[disable]': 0,
    }
    if (departmentIds && departmentIds.length > 0) {
      params['keys[departments]'] = departmentIds.join(',')
    }
    const res = await client.get<{
      data?: Array<RawSearchUser>
      list?: Array<RawSearchUser>
      last_page?: number
    }>('/api/users/search', params)

    const chunk = Array.isArray(res?.data)
      ? res.data
      : Array.isArray(res?.list)
        ? res.list
        : Array.isArray(res)
          ? (res as Array<RawSearchUser>)
          : []

    for (const u of chunk) {
      const uid = Number(u.userid)
      if (!Number.isInteger(uid) || uid <= 0) continue
      collected.push({
        userid: uid,
        nickname: u.nickname?.trim() || `用户#${uid}`,
        email: u.email || undefined,
        avatar: normalizeAvatar(u.userimg),
      })
    }

    const lastPage = Number(res?.last_page) || 1
    if (page >= lastPage || chunk.length < 100) break
  }
  return dedupeUsers(collected)
}

/** 批量补全用户基础信息（走 /api/users/basic，默认放行） */
export async function fetchUsersBasicInfo(
  token: string | null,
  userIds: Array<number>,
): Promise<Array<UserLite>> {
  const cleanIds = Array.from(
    new Set(userIds.filter((id) => Number.isInteger(id) && id > 0)),
  )
  if (cleanIds.length === 0) return []
  if (!token) {
    return cleanIds.map((id) => ({ userid: id, nickname: `用户#${id}` }))
  }
  try {
    const client = await makeClient(token)
    if (!client) return cleanIds.map((id) => ({ userid: id, nickname: `用户#${id}` }))
    const res = await client.get<
      | Array<RawSearchUser>
      | { data?: Array<RawSearchUser> }
    >('/api/users/basic', { userid: cleanIds.join(',') })
    const list = Array.isArray(res)
      ? res
      : Array.isArray(res?.data)
        ? res.data
        : []
    const map = new Map<number, UserLite>()
    for (const u of list) {
      const uid = Number(u.userid)
      if (uid > 0) {
        map.set(uid, {
          userid: uid,
          nickname: u.nickname?.trim() || `用户#${uid}`,
          email: u.email || undefined,
          avatar: normalizeAvatar(u.userimg),
        })
      }
    }
    return cleanIds.map(
      (id) => map.get(id) ?? { userid: id, nickname: `用户#${id}` },
    )
  } catch {
    return cleanIds.map((id) => ({ userid: id, nickname: `用户#${id}` }))
  }
}

/** 根据发布范围解析目标成员列表快照 */
export async function resolveTargetUsersForScope(params: {
  token: string | null
  scopeType: ScopeType
  scopeDepartmentIds: Array<number>
  includeSubDepartments: boolean
  scopeUserIds: Array<number>
  scopeUsers?: Array<UserLite>
  fallbackAuthor?: UserLite
}): Promise<Array<UserLite>> {
  if (params.scopeType === 'users') {
    const provided = dedupeUsers(params.scopeUsers ?? [])
    if (provided.length >= params.scopeUserIds.length && provided.length > 0) {
      return provided
    }
    return fetchUsersBasicInfo(params.token, params.scopeUserIds)
  }

  if (!params.token) {
    return params.fallbackAuthor ? [params.fallbackAuthor] : []
  }

  try {
    const client = await makeClient(params.token)
    if (!client) return params.fallbackAuthor ? [params.fallbackAuthor] : []

    if (params.scopeType === 'departments') {
      const allDepts = await listContactsDepartments(params.token)
      const expanded = expandDepartmentIds(
        params.scopeDepartmentIds,
        allDepts,
        params.includeSubDepartments,
      )
      if (expanded.length === 0) return []
      return await searchUsersPaginated(client, expanded)
    }

    // scopeType === 'all'
    return await searchUsersPaginated(client)
  } catch (e) {
    console.error('[announcements] resolveTargetUsersForScope failed:', (e as Error).message)
    return params.fallbackAuthor ? [params.fallbackAuthor] : []
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

async function fetchBotToken(
  client: DTClient,
  botUserId: number,
): Promise<string | null> {
  try {
    const dlg = await client.post<{ id?: number }>('/api/dialog/open/user', {
      userid: botUserId,
    })
    const dialogId = Number(dlg.id) || null
    if (!dialogId) return null

    await client.post('/api/dialog/msg/sendtext', {
      dialog_id: dialogId,
      text: '/token',
    })

    for (let i = 0; i < 6; i++) {
      await delay(1500)
      const res = await client.get<{
        list?: Array<{
          type?: string
          msg?: { type?: string; data?: { token?: string } }
        }>
      }>('/api/dialog/msg/list', { dialog_id: dialogId, take: 10 })
      const list = Array.isArray(res.list) ? res.list : []
      for (const m of list) {
        if (
          m.type === 'template' &&
          m.msg?.type === '/token' &&
          m.msg.data?.token
        ) {
          return String(m.msg.data.token)
        }
      }
    }
    return null
  } catch (e) {
    console.error('[announcements] fetchBotToken failed:', (e as Error).message)
    return null
  }
}

let ensureBotInFlight: Promise<{ userid: number | null; token: string } | null> | null =
  null

export async function ensureBot(
  operatorToken: string | null,
): Promise<{ userid: number | null; token: string } | null> {
  const cached = getBotConfig()
  if (cached.token) {
    return { userid: cached.userid, token: cached.token }
  }
  if (!operatorToken) return null

  if (ensureBotInFlight) return ensureBotInFlight

  ensureBotInFlight = (async () => {
    try {
      const client = await makeClient(operatorToken)
      if (!client) return null
      const name = cached.name || DEFAULT_BOT_NAME

      let botId: number | null = null
      try {
        const list = await client.get<{
          list?: Array<{ id?: number; name?: string }>
        }>('/api/users/bot/list')
        const found = (list.list ?? []).find((b) => b.name === name)
        if (found) botId = Number(found.id) || null
      } catch {
        // fallback to create
      }

      if (!botId) {
        const created = await client.post<{ id?: number }>(
          '/api/users/bot/edit',
          { name },
        )
        botId = Number(created.id) || null
      }
      if (!botId) return null

      const token = await fetchBotToken(client, botId)
      if (!token) return null

      setBotConfig({ userid: botId, token, name })
      return { userid: botId, token }
    } catch (e) {
      console.error('[announcements] ensureBot failed:', (e as Error).message)
      return null
    } finally {
      ensureBotInFlight = null
    }
  })()

  return ensureBotInFlight
}

export async function notifyUser(
  userid: number,
  text: string,
  operatorToken: string | null = null,
): Promise<boolean> {
  if (!userid || userid <= 0 || !text) return false
  const s = serverState()
  if (s.customNotifySender) {
    return s.customNotifySender(userid, text, operatorToken)
  }

  try {
    const bot = await ensureBot(operatorToken)
    if (bot?.token) {
      const client = await makeClient(bot.token)
      if (client) {
        const dlg = await client.post<{ id?: number }>(
          '/api/dialog/open/user',
          { userid },
        )
        const dialogId = Number(dlg.id) || null
        if (dialogId) {
          await client.post('/api/dialog/msg/sendtext', {
            dialog_id: dialogId,
            text,
            text_type: 'md',
          })
          return true
        }
      }
    }

    if (operatorToken) {
      const client = await makeClient(operatorToken)
      if (client) {
        await client.sendBotMessage({
          userid,
          text,
          bot_name: DEFAULT_BOT_NAME,
        })
        return true
      }
    }

    return false
  } catch (e) {
    console.error('[announcements] notifyUser failed:', (e as Error).message)
    return false
  }
}

/** 构造 DooTask 聊天卡片内的 open-micro-app 按钮（纯文本无 emoji，data-app-key="home"） */
export function buildOpenAppCard(
  query: Record<string, string>,
  label: string,
): string {
  const id = appId()
  const encoded = JSON.stringify(query)
  return `> <div class="open-micro-app" data-app-id="${id}" data-app-key="home" data-app-query='${encoded}'>${label}</div>`
}

/** 构造公告发布/催办的纯文本加粗标题 Markdown 卡片（严禁使用 emoji 防止缺字方框） */
export function buildAnnouncementBotMarkdown(params: {
  announcement: Announcement
  kind: 'publish' | 'nudge'
}): string {
  const { announcement, kind } = params
  const prefix =
    kind === 'nudge'
      ? '【必读催办】'
      : announcement.requireAck
        ? '【必读公告】'
        : '【企业公告】'
  const lines = [
    `**${prefix}${announcement.title}**`,
    `- **分类**：${announcement.categoryName || '企业公告'}`,
    `- **发布人**：${announcement.authorName}`,
  ]
  if (announcement.summary) {
    lines.push(`- **摘要**：${announcement.summary.slice(0, 120)}`)
  }
  if (announcement.requireAck) {
    lines.push('- **回执要求**：需阅读并点击「我已阅读并知晓」完成签收')
  }
  lines.push(
    '',
    buildOpenAppCard(
      { announcementId: announcement.id },
      announcement.requireAck ? '立即查看并签收回执' : '查看公告详情',
    ),
  )
  return lines.join('\n')
}

/** 推送单个用户的菜单未读角标（badge_clear_on_open: false，精准推送必读未确认计数） */
export async function syncUserBadge(params: {
  userId: number
  userDepartmentIds?: Array<number>
  allDepartments?: Array<Pick<DepartmentLite, 'id' | 'parentId'>>
}): Promise<number> {
  const count = countUnreadRequiredForUser({
    userId: params.userId,
    userDepartmentIds: params.userDepartmentIds,
    allDepartments: params.allDepartments,
  })

  const s = serverState()
  if (s.customBadgeSetter) {
    await s.customBadgeSetter(params.userId, count, 'home')
    return count
  }

  const secret = process.env.APP_SECRET?.trim()
  if (!secret) return count

  try {
    const client = await makeClient('', { appid: appId(), secret })
    if (!client) return count
    await client.setAppBadge(
      params.userId,
      count > 0
        ? { count, menuKey: 'home' }
        : { count: 0, dot: false, menuKey: 'home' },
    )
  } catch (e) {
    console.error('[announcements] syncUserBadge failed:', (e as Error).message)
  }
  return count
}

/** 批量同步多个用户的菜单角标 */
export async function syncBadgesForUsers(userIds: Array<number>): Promise<void> {
  const unique = Array.from(
    new Set(userIds.filter((id) => Number.isInteger(id) && id > 0)),
  )
  if (unique.length === 0) return

  const chunkSize = 20
  for (let i = 0; i < unique.length; i += chunkSize) {
    const batch = unique.slice(i, i + chunkSize)
    await Promise.all(
      batch.map((uid) => syncUserBadge({ userId: uid }).catch(() => {})),
    )
  }
}

/** 公告发布时推送机器人卡片并同步角标 */
export async function dispatchAnnouncementPublishEffects(params: {
  announcement: Announcement
  operatorToken: string | null
}): Promise<{ notifiedCount: number }> {
  const { announcement, operatorToken } = params
  const targets = announcement.targetUserIds.filter((id) => id > 0)
  const text = buildAnnouncementBotMarkdown({
    announcement,
    kind: 'publish',
  })

  let notifiedCount = 0
  for (const uid of targets.slice(0, 200)) {
    const ok = await notifyUser(uid, text, operatorToken).catch(() => false)
    if (ok) notifiedCount += 1
  }

  if (announcement.requireAck && targets.length > 0) {
    await syncBadgesForUsers(targets)
  }

  return { notifiedCount }
}
