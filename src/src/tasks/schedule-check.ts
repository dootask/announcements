import { defineTask } from 'nitro/task'
import { runScheduleCheck } from '#/lib/scheduler'

export default defineTask({
  meta: {
    name: 'announcements:schedule-check',
    description: '每分钟检查到点定时发布的公告与到期自动下线的公告',
  },
  async run() {
    const result = await runScheduleCheck()
    if (result.publishedIds.length > 0 || result.expiredIds.length > 0) {
      console.log('[announcements] schedule-check:', JSON.stringify(result))
    }
    return { result }
  },
})
