import { getDb } from '#/lib/db'
import type { PluginSettings } from '#/lib/types'

export interface BotConfig {
  userid: number | null
  token: string | null
  name: string
}

function getRawSetting(key: string): string | null {
  const db = getDb()
  const row = db
    .prepare('SELECT value FROM sys_settings WHERE key = ?')
    .get(key) as { value: string } | undefined
  return row?.value ?? null
}

function setRawSetting(key: string, value: string): void {
  const db = getDb()
  const now = new Date().toISOString()
  db.prepare(
    `INSERT INTO sys_settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, now)
}

export function getBotConfig(): BotConfig {
  const raw = getRawSetting('bot_config')
  if (!raw) return { userid: null, token: null, name: '企业公告助手' }
  try {
    const parsed = JSON.parse(raw) as Partial<BotConfig>
    return {
      userid: typeof parsed.userid === 'number' ? parsed.userid : null,
      token: typeof parsed.token === 'string' && parsed.token ? parsed.token : null,
      name: parsed.name?.trim() || '企业公告助手',
    }
  } catch {
    return { userid: null, token: null, name: '企业公告助手' }
  }
}

export function setBotConfig(config: BotConfig): void {
  setRawSetting('bot_config', JSON.stringify(config))
}

export function getKnownAdminIds(): Array<number> {
  const raw = getRawSetting('known_admin_ids')
  if (!raw) return []
  try {
    const arr = JSON.parse(raw) as Array<unknown>
    return arr
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n > 0)
  } catch {
    return []
  }
}

export function recordKnownAdminId(userid: number): void {
  if (!Number.isInteger(userid) || userid <= 0) return
  const existing = getKnownAdminIds()
  if (existing.includes(userid)) return
  setRawSetting('known_admin_ids', JSON.stringify([...existing, userid]))
}

export function getPluginSettings(): PluginSettings {
  const envCooldown = Number.parseInt(
    process.env.ANNOUNCEMENTS_NUDGE_COOLDOWN_MINUTES || '30',
    10,
  )
  const fallbackCooldown =
    Number.isFinite(envCooldown) && envCooldown >= 1 ? envCooldown : 30

  const raw = getRawSetting('plugin_settings')
  if (!raw) {
    return {
      nudgeCooldownMinutes: fallbackCooldown,
      defaultWatermark: false,
      defaultCommentsEnabled: true,
    }
  }
  try {
    const parsed = JSON.parse(raw) as Partial<PluginSettings>
    const cooldown = Number(parsed.nudgeCooldownMinutes)
    return {
      nudgeCooldownMinutes:
        Number.isFinite(cooldown) && cooldown >= 1 && cooldown <= 1440
          ? Math.round(cooldown)
          : fallbackCooldown,
      defaultWatermark: Boolean(parsed.defaultWatermark),
      defaultCommentsEnabled:
        typeof parsed.defaultCommentsEnabled === 'boolean'
          ? parsed.defaultCommentsEnabled
          : true,
    }
  } catch {
    return {
      nudgeCooldownMinutes: fallbackCooldown,
      defaultWatermark: false,
      defaultCommentsEnabled: true,
    }
  }
}

export function savePluginSettings(
  patch: Partial<PluginSettings>,
): PluginSettings {
  const current = getPluginSettings()
  const next: PluginSettings = {
    nudgeCooldownMinutes:
      patch.nudgeCooldownMinutes !== undefined
        ? Math.min(1440, Math.max(1, Math.round(patch.nudgeCooldownMinutes)))
        : current.nudgeCooldownMinutes,
    defaultWatermark:
      patch.defaultWatermark !== undefined
        ? Boolean(patch.defaultWatermark)
        : current.defaultWatermark,
    defaultCommentsEnabled:
      patch.defaultCommentsEnabled !== undefined
        ? Boolean(patch.defaultCommentsEnabled)
        : current.defaultCommentsEnabled,
  }
  setRawSetting('plugin_settings', JSON.stringify(next))
  return next
}
