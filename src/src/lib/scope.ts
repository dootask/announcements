import type { DepartmentLite, ScopeType, UserLite } from '#/lib/types'

/**
 * 展开部门 ID 集合：当 includeSubDepartments=true 时，递归收集所有子部门 ID。
 */
export function expandDepartmentIds(
  selectedIds: Array<number>,
  allDepartments: Array<Pick<DepartmentLite, 'id' | 'parentId'>>,
  includeSubDepartments: boolean,
): Array<number> {
  const validSelected = Array.from(
    new Set(selectedIds.filter((id) => Number.isInteger(id) && id > 0)),
  )
  if (!includeSubDepartments || validSelected.length === 0) {
    return validSelected
  }

  const childrenMap = new Map<number, Array<number>>()
  for (const dept of allDepartments) {
    if (!Number.isInteger(dept.id) || dept.id <= 0) continue
    const pid = Number(dept.parentId) || 0
    if (pid > 0) {
      const list = childrenMap.get(pid) ?? []
      list.push(dept.id)
      childrenMap.set(pid, list)
    }
  }

  const visited = new Set<number>()
  const queue = [...validSelected]
  while (queue.length > 0) {
    const current = queue.shift()!
    if (visited.has(current)) continue
    visited.add(current)
    const children = childrenMap.get(current)
    if (children) {
      for (const childId of children) {
        if (!visited.has(childId)) queue.push(childId)
      }
    }
  }
  return Array.from(visited)
}

export interface ScopeTarget {
  scopeType: ScopeType
  scopeDepartmentIds: Array<number>
  includeSubDepartments: boolean
  scopeUserIds: Array<number>
  targetUserIds?: Array<number>
  authorId: number
}

/**
 * 判断某个用户是否在公告的可见/接收范围内。
 * 规则：
 * - 发布人本人与管理员始终可见（由调用方控制 isAdmin）；
 * - scopeType === 'all' → 全员可见；
 * - scopeType === 'users' → 用户在 scopeUserIds 或 targetUserIds 内；
 * - scopeType === 'departments' → 用户所属部门命中展开后的部门集合，或在发布时解析的 targetUserIds 内。
 */
export function isUserInAnnouncementScope(params: {
  announcement: ScopeTarget
  userId: number
  userDepartmentIds?: Array<number>
  allDepartments?: Array<Pick<DepartmentLite, 'id' | 'parentId'>>
}): boolean {
  const { announcement, userId } = params
  if (announcement.authorId === userId) return true
  if (announcement.scopeType === 'all') return true

  if (announcement.scopeType === 'users') {
    if (announcement.scopeUserIds.includes(userId)) return true
    if (announcement.targetUserIds?.includes(userId)) return true
    return false
  }

  if (announcement.scopeType === 'departments') {
    if (announcement.targetUserIds?.includes(userId)) return true
    const userDeptIds = params.userDepartmentIds ?? []
    if (userDeptIds.length === 0) return false
    const expanded = expandDepartmentIds(
      announcement.scopeDepartmentIds,
      params.allDepartments ?? [],
      announcement.includeSubDepartments,
    )
    const expandedSet = new Set(expanded)
    return userDeptIds.some((deptId) => expandedSet.has(deptId))
  }

  return false
}

/** 去重并过滤非法用户 */
export function dedupeUsers(users: Array<UserLite>): Array<UserLite> {
  const map = new Map<number, UserLite>()
  for (const u of users) {
    if (!Number.isInteger(u.userid) || u.userid <= 0) continue
    if (!map.has(u.userid)) {
      map.set(u.userid, {
        userid: u.userid,
        nickname: u.nickname?.trim() || `用户#${u.userid}`,
        email: u.email,
        avatar: u.avatar,
      })
    }
  }
  return Array.from(map.values())
}
