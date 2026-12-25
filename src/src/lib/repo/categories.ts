import crypto from 'node:crypto'
import { getDb } from '#/lib/db'
import type { Category } from '#/lib/types'

interface CategoryRow {
  id: string
  name: string
  color: string
  sort_order: number
  is_default: number
  created_at: string
}

function mapRow(row: CategoryRow): Category {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    sortOrder: row.sort_order,
    isDefault: row.is_default === 1,
    createdAt: row.created_at,
  }
}

export function listCategories(): Array<Category> {
  const db = getDb()
  const rows = db
    .prepare('SELECT * FROM categories ORDER BY sort_order ASC, created_at ASC')
    .all() as Array<CategoryRow>
  return rows.map(mapRow)
}

export function getCategory(id: string): Category | null {
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM categories WHERE id = ?')
    .get(id) as CategoryRow | undefined
  return row ? mapRow(row) : null
}

export function createCategory(input: {
  name: string
  color?: string
  sortOrder?: number
}): Category {
  const db = getDb()
  const name = input.name.trim()
  if (!name) throw new Error('分类名称不能为空')

  const id = `cat_${crypto.randomBytes(6).toString('hex')}`
  const color = /^#[0-9a-fA-F]{6}$/.test(input.color ?? '')
    ? input.color!
    : '#84c56a'
  const maxOrder = (
    db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories').get() as {
      m: number
    }
  ).m
  const sortOrder =
    typeof input.sortOrder === 'number' && Number.isFinite(input.sortOrder)
      ? Math.round(input.sortOrder)
      : maxOrder + 10
  const now = new Date().toISOString()

  db.prepare(
    `INSERT INTO categories (id, name, color, sort_order, is_default, created_at)
     VALUES (?, ?, ?, ?, 0, ?)`,
  ).run(id, name, color, sortOrder, now)

  return {
    id,
    name,
    color,
    sortOrder,
    isDefault: false,
    createdAt: now,
  }
}

export function updateCategory(
  id: string,
  input: { name?: string; color?: string; sortOrder?: number },
): Category | null {
  const existing = getCategory(id)
  if (!existing) return null

  const name = input.name !== undefined ? input.name.trim() : existing.name
  if (!name) throw new Error('分类名称不能为空')
  const color =
    input.color !== undefined && /^#[0-9a-fA-F]{6}$/.test(input.color)
      ? input.color
      : existing.color
  const sortOrder =
    typeof input.sortOrder === 'number' && Number.isFinite(input.sortOrder)
      ? Math.round(input.sortOrder)
      : existing.sortOrder

  const db = getDb()
  db.prepare(
    'UPDATE categories SET name = ?, color = ?, sort_order = ? WHERE id = ?',
  ).run(name, color, sortOrder, id)

  return { ...existing, name, color, sortOrder }
}

export function deleteCategory(id: string): { deleted: boolean; error?: string } {
  const db = getDb()
  const existing = getCategory(id)
  if (!existing) return { deleted: false, error: '分类不存在' }

  const total = (
    db.prepare('SELECT COUNT(*) AS c FROM categories').get() as { c: number }
  ).c
  if (total <= 1) {
    return { deleted: false, error: '至少需要保留一个分类' }
  }

  const fallback = db
    .prepare('SELECT id FROM categories WHERE id != ? ORDER BY sort_order ASC LIMIT 1')
    .get(id) as { id: string } | undefined

  if (fallback) {
    db.prepare('UPDATE announcements SET category_id = ? WHERE category_id = ?').run(
      fallback.id,
      id,
    )
  }
  db.prepare('DELETE FROM categories WHERE id = ?').run(id)
  return { deleted: true }
}
