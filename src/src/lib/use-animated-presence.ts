import { useEffect, useState } from 'react'

/**
 * 轻量进出场过渡挂载 Hook：
 * - open=true 时先挂载 data-state="closed"，下一帧切到 data-state="open" 触发平滑进场；
 * - open=false 时立刻切到 data-state="closed"，等待 exitDurationMs 离场动画结束后再卸载。
 */
export function useAnimatedPresence(
  open: boolean,
  exitDurationMs = 200,
): { mounted: boolean; state: 'open' | 'closed' } {
  const [mounted, setMounted] = useState(open)
  const [state, setState] = useState<'open' | 'closed'>('closed')

  useEffect(() => {
    if (open) {
      setMounted(true)
      let raf2 = 0
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setState('open')
        })
      })
      return () => {
        cancelAnimationFrame(raf1)
        if (raf2) cancelAnimationFrame(raf2)
      }
    }

    setState('closed')
    const timer = window.setTimeout(() => {
      setMounted(false)
    }, exitDurationMs)
    return () => {
      window.clearTimeout(timer)
    }
  }, [open, exitDurationMs])

  return { mounted, state }
}
