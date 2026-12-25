import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { getDb } from '#/lib/db'
import type { AttachmentRef } from '#/lib/types'

/** 严禁上传的高危可执行/脚本/XSS 类型扩展名 */
export const DANGEROUS_EXTENSIONS = new Set([
  'html',
  'htm',
  'xhtml',
  'shtml',
  'js',
  'mjs',
  'cjs',
  'jsx',
  'ts',
  'tsx',
  'svg',
  'svgz',
  'php',
  'phtml',
  'phar',
  'jsp',
  'jspx',
  'asp',
  'aspx',
  'exe',
  'bat',
  'cmd',
  'com',
  'sh',
  'bash',
  'zsh',
  'ps1',
  'vbs',
  'jar',
  'dll',
  'so',
  'msi',
  'scr',
  'reg',
])

export function resolveUploadsDir(): string {
  if (process.env.ANNOUNCEMENTS_UPLOADS_DIR) {
    return process.env.ANNOUNCEMENTS_UPLOADS_DIR
  }
  const prodDir = '/app/data'
  if (process.env.NODE_ENV === 'production' || fs.existsSync(prodDir)) {
    return path.join(prodDir, 'uploads')
  }
  return path.join(process.cwd(), 'data', 'uploads')
}

export function extractExt(filename: string): string {
  const base = path.basename(filename)
  const idx = base.lastIndexOf('.')
  if (idx <= 0 || idx === base.length - 1) return ''
  return base.slice(idx + 1).toLowerCase().replace(/[^a-z0-9]/g, '')
}

export function isDangerousFile(filename: string, mimeType = ''): boolean {
  const ext = extractExt(filename)
  if (ext && DANGEROUS_EXTENSIONS.has(ext)) return true
  const mime = mimeType.toLowerCase()
  if (
    mime.includes('text/html') ||
    mime.includes('image/svg') ||
    mime.includes('javascript') ||
    mime.includes('x-php')
  ) {
    return true
  }
  return false
}

export interface StoredFileRow {
  id: string
  announcement_id: string | null
  original_name: string
  stored_name: string
  mime_type: string
  size: number
  uploader_id: number
  created_at: string
}

export async function saveUploadedAttachment(params: {
  file: File
  uploaderId: number
  announcementId?: string | null
  maxSizeMb?: number
}): Promise<AttachmentRef> {
  const originalName = path.basename(params.file.name || 'attachment').slice(0, 200)
  const ext = extractExt(originalName)
  const mimeType = (params.file.type || 'application/octet-stream').toLowerCase()

  if (isDangerousFile(originalName, mimeType)) {
    throw new Error(`为防范安全风险，禁止上传 .${ext || 'unknown'} 类型文件`)
  }

  const maxMb = Math.min(50, Math.max(1, params.maxSizeMb ?? 30))
  const maxBytes = maxMb * 1024 * 1024

  if (params.file.size <= 0) {
    throw new Error('文件内容为空')
  }
  if (params.file.size > maxBytes) {
    throw new Error(`单个附件大小不能超过 ${maxMb}MB`)
  }

  const id = `att_${crypto.randomBytes(10).toString('hex')}`
  const safeExt = ext ? `.${ext}` : '.bin'
  const storedName = `${id}${safeExt}`

  const dir = resolveUploadsDir()
  fs.mkdirSync(dir, { recursive: true })
  const destPath = path.join(dir, storedName)

  const buf = Buffer.from(await params.file.arrayBuffer())
  fs.writeFileSync(destPath, buf)

  const db = getDb()
  const now = new Date().toISOString()
  db.prepare(
    `INSERT INTO uploaded_files (
      id, announcement_id, original_name, stored_name, mime_type, size, uploader_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    params.announcementId ?? null,
    originalName,
    storedName,
    mimeType,
    buf.length,
    params.uploaderId,
    now,
  )

  return {
    id,
    name: originalName,
    size: buf.length,
    mimeType,
    url: `/apps/announcements/api/uploads/${id}`,
  }
}

export function getUploadedFileRecord(id: string): StoredFileRow | null {
  if (!/^att_[a-f0-9]{20}$/.test(id)) return null
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM uploaded_files WHERE id = ?')
    .get(id) as StoredFileRow | undefined
  return row ?? null
}

export function readUploadedFileBuffer(record: StoredFileRow): Buffer | null {
  const dir = resolveUploadsDir()
  const safeName = path.basename(record.stored_name)
  const fullPath = path.join(dir, safeName)
  if (!fullPath.startsWith(path.resolve(dir))) return null
  if (!fs.existsSync(fullPath)) return null
  return fs.readFileSync(fullPath)
}

interface DownloadTokenEntry {
  fileId: string
  expiresAt: number
}

const DOWNLOAD_TOKENS_KEY = Symbol.for('announcements.download-tokens')

function tokenStore(): Map<string, DownloadTokenEntry> {
  const g = globalThis as unknown as Record<
    symbol,
    Map<string, DownloadTokenEntry> | undefined
  >
  return (g[DOWNLOAD_TOKENS_KEY] ??= new Map())
}

export function createShortDownloadToken(fileId: string, ttlMs = 60_000): string {
  const store = tokenStore()
  const now = Date.now()
  for (const [k, v] of store.entries()) {
    if (v.expiresAt <= now) store.delete(k)
  }
  const token = crypto.randomBytes(18).toString('base64url')
  store.set(token, { fileId, expiresAt: now + ttlMs })
  return token
}

export function resolveShortDownloadToken(token: string): string | null {
  const store = tokenStore()
  const entry = store.get(token)
  if (!entry) return null
  if (entry.expiresAt <= Date.now()) {
    store.delete(token)
    return null
  }
  return entry.fileId
}
