import {
  dispatchAnnouncementPublishEffects,
  syncBadgesForUsers,
} from '#/lib/dootask-server'
import {
  listDueScheduledAnnouncements,
  listExpiredPublishedAnnouncements,
  updateAnnouncement,
} from '#/lib/repo/announcements'

export interface ScheduleCheckResult {
  checkedAt: string
  publishedIds: Array<string>
  expiredIds: Array<string>
}

/**
 * 每分钟执行一次定时检查：
 * 1. 到点定时发布（status = 'scheduled' && scheduled_at <= now）→ 转为 published、触发机器人推送与角标更新；
 * 2. 到期自动下线（status = 'published' && expires_at <= now）→ 转为 expired、重算相关用户角标。
 */
export async function runScheduleCheck(
  now: Date = new Date(),
): Promise<ScheduleCheckResult> {
  const nowIso = now.toISOString()
  const publishedIds: Array<string> = []
  const expiredIds: Array<string> = []

  const dueList = listDueScheduledAnnouncements(nowIso)
  for (const ann of dueList) {
    // 如果定时发布的同时已经过了有效期，直接归为已过期
    if (ann.expiresAt && ann.expiresAt <= nowIso) {
      updateAnnouncement(ann.id, {
        status: 'expired',
        publishedAt: ann.scheduledAt ?? nowIso,
      })
      expiredIds.push(ann.id)
      continue
    }

    const updated = updateAnnouncement(ann.id, {
      status: 'published',
      publishedAt: nowIso,
    })
    if (updated) {
      publishedIds.push(updated.id)
      await dispatchAnnouncementPublishEffects({
        announcement: updated,
        operatorToken: null,
      }).catch(() => {})
    }
  }

  const expiredList = listExpiredPublishedAnnouncements(nowIso)
  const affectedUsers = new Set<number>()
  for (const ann of expiredList) {
    const updated = updateAnnouncement(ann.id, { status: 'expired' })
    if (updated) {
      expiredIds.push(updated.id)
      if (updated.requireAck) {
        for (const uid of updated.targetUserIds) {
          affectedUsers.add(uid)
        }
      }
    }
  }

  if (affectedUsers.size > 0) {
    await syncBadgesForUsers(Array.from(affectedUsers)).catch(() => {})
  }

  return {
    checkedAt: nowIso,
    publishedIds,
    expiredIds,
  }
}
