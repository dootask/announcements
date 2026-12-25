import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Building2,
  Eye,
  FilePenLine,
  Paperclip,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react'
import { AppSelect } from '@/components/AppSelect'
import { announcementsApi, type AnnouncementSavePayload } from '@/lib/api'
import { useBackLayer } from '@/lib/back-intercept'
import {
  confirmAction,
  pickDooTaskUsers,
  showToast,
} from '@/lib/dootask'
import { holdDrawerCapsule } from '@/lib/host-layout'
import { useI18n } from '@/lib/i18n'
import { renderMarkdownToSafeHtml } from '@/lib/markdown'
import { useAnimatedPresence } from '@/lib/use-animated-presence'
import type {
  Announcement,
  AttachmentRef,
  Category,
  DepartmentLite,
  PluginSettings,
  ScopeType,
  UserLite,
} from '@/lib/types'

interface EditorDrawerProps {
  open: boolean
  editing: Announcement | null
  categories: Array<Category>
  departments: Array<DepartmentLite>
  settings: PluginSettings
  onClose: () => void
  onSaved: (ann: Announcement) => void
}

function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function AnnouncementEditorDrawer({
  open,
  editing,
  categories,
  departments,
  settings,
  onClose,
  onSaved,
}: EditorDrawerProps) {
  const { t } = useI18n()
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const [frozenEditing, setFrozenEditing] = useState<Announcement | null>(editing)
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [contentMd, setContentMd] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [scopeType, setScopeType] = useState<ScopeType>('all')
  const [scopeDeptIds, setScopeDeptIds] = useState<Array<number>>([])
  const [includeSubDepts, setIncludeSubDepts] = useState(true)
  const [scopeUsers, setScopeUsers] = useState<Array<UserLite>>([])
  const [attachments, setAttachments] = useState<Array<AttachmentRef>>([])
  const [isPinned, setIsPinned] = useState(false)
  const [requireAck, setRequireAck] = useState(false)
  const [watermarkEnabled, setWatermarkEnabled] = useState(false)
  const [commentsEnabled, setCommentsEnabled] = useState(true)
  const [publicEnabled, setPublicEnabled] = useState(false)
  const [scheduledAt, setScheduledAt] = useState('')
  const [expiresAt, setExpiresAt] = useState('')
  const [editorMode, setEditorMode] = useState<'write' | 'preview'>('write')
  const [uploading, setUploading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [manualUserId, setManualUserId] = useState('')
  const { mounted, state: animState } = useAnimatedPresence(open, 200)

  useBackLayer(open, onClose)

  useEffect(() => {
    if (!open) return
    return holdDrawerCapsule()
  }, [open])

  useEffect(() => {
    if (!open) return
    setFrozenEditing(editing)
    if (editing) {
      setTitle(editing.title)
      setSummary(editing.summary)
      setContentMd(editing.contentMd)
      setCategoryId(editing.categoryId || categories[0]?.id || '')
      setScopeType(editing.scopeType)
      setScopeDeptIds(editing.scopeDepartmentIds)
      setIncludeSubDepts(editing.includeSubDepartments)
      setScopeUsers(editing.scopeUsers)
      setAttachments(editing.attachments)
      setIsPinned(editing.isPinned)
      setRequireAck(editing.requireAck)
      setWatermarkEnabled(editing.watermarkEnabled)
      setCommentsEnabled(editing.commentsEnabled)
      setPublicEnabled(editing.publicEnabled)
      setScheduledAt(toDatetimeLocalValue(editing.scheduledAt))
      setExpiresAt(toDatetimeLocalValue(editing.expiresAt))
    } else {
      setTitle('')
      setSummary('')
      setContentMd('')
      setCategoryId(categories[0]?.id || '')
      setScopeType('all')
      setScopeDeptIds([])
      setIncludeSubDepts(true)
      setScopeUsers([])
      setAttachments([])
      setIsPinned(false)
      setRequireAck(false)
      setWatermarkEnabled(settings.defaultWatermark)
      setCommentsEnabled(settings.defaultCommentsEnabled)
      setPublicEnabled(false)
      setScheduledAt('')
      setExpiresAt('')
    }
    setEditorMode('write')
  }, [open, editing, categories, settings])

  const previewHtml = useMemo(
    () => renderMarkdownToSafeHtml(contentMd),
    [contentMd],
  )

  if (!mounted) return null

  const activeEditing = open ? editing : frozenEditing

  const toggleDept = (deptId: number) => {
    setScopeDeptIds((prev) =>
      prev.includes(deptId) ? prev.filter((id) => id !== deptId) : [...prev, deptId],
    )
  }

  const handlePickUsers = async () => {
    const picked = await pickDooTaskUsers({
      selected: scopeUsers.map((u) => u.userid),
    })
    if (picked !== null) {
      setScopeUsers(picked)
    } else {
      await showToast('info', '请在 DooTask 内使用通讯录选人，或在下方手动添加用户 ID')
    }
  }

  const handleAddManualUser = () => {
    const uid = Number.parseInt(manualUserId.trim(), 10)
    if (!Number.isInteger(uid) || uid <= 0) return
    if (!scopeUsers.some((u) => u.userid === uid)) {
      setScopeUsers((prev) => [...prev, { userid: uid, nickname: `用户#${uid}` }])
    }
    setManualUserId('')
  }

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files || files.length === 0) return
    setUploading(true)
    try {
      for (const file of Array.from(files)) {
        const res = await announcementsApi.uploadAttachment(file)
        setAttachments((prev) => [...prev, res.attachment])
      }
    } catch (err) {
      await showToast('error', (err as Error).message)
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleSubmit = async (targetStatus: 'draft' | 'scheduled' | 'published') => {
    if (!title.trim()) {
      await showToast('warning', t.fieldTitlePlaceholder)
      return
    }
    if (!contentMd.trim()) {
      await showToast('warning', t.fieldContentPlaceholder)
      return
    }
    if (targetStatus === 'scheduled' && !scheduledAt) {
      await showToast('warning', t.fieldScheduledAt)
      return
    }
    if (scopeType === 'departments' && scopeDeptIds.length === 0) {
      await showToast('warning', t.selectDepartments)
      return
    }
    if (scopeType === 'users' && scopeUsers.length === 0) {
      await showToast('warning', t.selectMembers)
      return
    }

    if (targetStatus === 'published' && activeEditing?.status !== 'published') {
      const ok = await confirmAction({
        title: t.confirmPublishTitle,
        content: t.confirmPublishDesc,
        okType: 'primary',
      })
      if (!ok) return
    }

    const deptNameMap = new Map(departments.map((d) => [d.id, d.name]))
    const payload: AnnouncementSavePayload = {
      title: title.trim(),
      summary: summary.trim(),
      contentMd,
      categoryId: categoryId || categories[0]?.id || 'cat_policy',
      status: targetStatus,
      isPinned,
      requireAck,
      watermarkEnabled,
      commentsEnabled,
      scopeType,
      scopeDepartmentIds: scopeType === 'departments' ? scopeDeptIds : [],
      scopeDepartmentNames:
        scopeType === 'departments'
          ? scopeDeptIds.map((id) => deptNameMap.get(id) || `#${id}`)
          : [],
      includeSubDepartments: includeSubDepts,
      scopeUserIds: scopeType === 'users' ? scopeUsers.map((u) => u.userid) : [],
      scopeUsers: scopeType === 'users' ? scopeUsers : [],
      scheduledAt:
        targetStatus === 'scheduled' && scheduledAt
          ? new Date(scheduledAt).toISOString()
          : null,
      expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
      publicEnabled,
      attachments,
    }

    setSubmitting(true)
    try {
      const res = activeEditing
        ? await announcementsApi.updateAnnouncement(activeEditing.id, payload)
        : await announcementsApi.createAnnouncement(payload)
      onSaved(res.announcement)
    } catch (err) {
      await showToast('error', (err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      data-state={animState}
      className="ann-backdrop fixed inset-0 z-40 flex justify-end"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        data-state={animState}
        className="ann-drawer-panel w-full md:max-w-2xl h-full bg-[var(--canvas)] shadow-[var(--drawer-shadow)] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div className="ann-drawer-header bg-[var(--block)] border-b border-[var(--separator)]">
          <button
            type="button"
            onClick={onClose}
            className="ann-header-btn w-8 rounded-lg flex items-center justify-center text-[var(--text-2)] ann-hover-fill shrink-0"
            aria-label={t.detailBack}
          >
            <ArrowLeft className="w-4 h-4 md:hidden" />
            <X className="w-4 h-4 hidden md:block" />
          </button>
          <h2 className="text-[15px] font-semibold truncate flex-1">
            {activeEditing ? t.editorEditTitle : t.editorCreateTitle}
          </h2>
        </div>

        {/* Form Body */}
        <div className="flex-1 overflow-y-auto p-4 md:p-5 space-y-4">
          <div className="rounded-xl bg-[var(--block)] p-4 space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-[var(--text-2)] mb-1.5">
                {t.fieldTitle} *
              </label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t.fieldTitlePlaceholder}
                maxLength={200}
                className="ann-input"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[var(--text-2)] mb-1.5">
                  {t.fieldCategory}
                </label>
                <AppSelect
                  variant="field"
                  value={categoryId}
                  onValueChange={setCategoryId}
                  options={categories.map((cat) => ({
                    value: cat.id,
                    label: cat.name,
                  }))}
                  aria-label={t.fieldCategory}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-2)] mb-1.5">
                  {t.fieldSummary}
                </label>
                <input
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder={t.fieldSummaryPlaceholder}
                  maxLength={300}
                  className="ann-input"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-[var(--text-2)]">
                  {t.fieldContent} *
                </label>
                <div className="inline-flex rounded-lg bg-[var(--fill)] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setEditorMode('write')}
                    className={`px-2.5 py-1 rounded-md flex items-center gap-1 transition-colors ${
                      editorMode === 'write'
                        ? 'bg-[var(--segment)] text-[var(--text)] font-medium shadow-[var(--segment-shadow)]'
                        : 'text-[var(--text-2)]'
                    }`}
                  >
                    <FilePenLine className="w-3.5 h-3.5" />
                    {t.tabWrite}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditorMode('preview')}
                    className={`px-2.5 py-1 rounded-md flex items-center gap-1 transition-colors ${
                      editorMode === 'preview'
                        ? 'bg-[var(--segment)] text-[var(--text)] font-medium shadow-[var(--segment-shadow)]'
                        : 'text-[var(--text-2)]'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    {t.tabPreview}
                  </button>
                </div>
              </div>

              {editorMode === 'write' ? (
                <textarea
                  value={contentMd}
                  onChange={(e) => setContentMd(e.target.value)}
                  placeholder={t.fieldContentPlaceholder}
                  rows={8}
                  className="ann-textarea font-mono text-[13.5px] leading-relaxed"
                />
              ) : (
                <div
                  className="min-h-[190px] rounded-xl bg-[var(--block-2)] p-3.5 ann-md"
                  dangerouslySetInnerHTML={{
                    __html:
                      previewHtml ||
                      `<p class="text-xs text-[var(--text-3)]">${t.fieldContentPlaceholder}</p>`,
                  }}
                />
              )}
            </div>
          </div>

          {/* Scope selector */}
          <div className="rounded-xl bg-[var(--block)] p-4 space-y-3">
            <div className="text-xs font-medium text-[var(--text-2)]">
              {t.fieldScope}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'all', label: t.scopeAll },
                  { id: 'departments', label: t.scopeDepartments },
                  { id: 'users', label: t.scopeUsers },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setScopeType(opt.id)}
                  className={`h-9 rounded-lg text-xs font-medium transition-colors ${
                    scopeType === opt.id
                      ? 'bg-[var(--primary-soft)] text-[var(--primary-text)] ring-1 ring-[var(--brand)]'
                      : 'bg-[var(--fill)] text-[var(--text-2)] ann-hover-fill'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {scopeType === 'departments' && (
              <div className="space-y-2.5 pt-1">
                <label className="flex items-center justify-between text-xs text-[var(--text-2)]">
                  <span>{t.includeSubDepts}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={includeSubDepts}
                    onClick={() => setIncludeSubDepts((v) => !v)}
                    className="ann-switch"
                  />
                </label>
                <div className="max-h-48 overflow-y-auto rounded-xl bg-[var(--block-2)] p-2 space-y-1">
                  {departments.length === 0 ? (
                    <div className="text-xs text-[var(--text-3)] p-2">
                      暂无组织部门数据
                    </div>
                  ) : (
                    departments.map((dept) => {
                      const checked = scopeDeptIds.includes(dept.id)
                      return (
                        <label
                          key={dept.id}
                          className="flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer ann-hover-fill text-sm"
                          style={{ paddingLeft: `${8 + dept.level * 16}px` }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleDept(dept.id)}
                            className="accent-[var(--brand)] rounded"
                          />
                          <Building2 className="w-3.5 h-3.5 text-[var(--text-3)] shrink-0" />
                          <span className="truncate flex-1">{dept.name}</span>
                          {dept.totalCount > 0 && (
                            <span className="text-xs text-[var(--text-3)]">
                              {dept.totalCount}
                            </span>
                          )}
                        </label>
                      )
                    })
                  )}
                </div>
              </div>
            )}

            {scopeType === 'users' && (
              <div className="space-y-2.5 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handlePickUsers}
                    className="h-8 px-3 rounded-lg bg-[var(--fill-button)] text-xs font-medium flex items-center gap-1.5 ann-hover-fill"
                  >
                    <Users className="w-3.5 h-3.5" />
                    {t.pickUsersBtn}
                  </button>
                  <div className="flex items-center gap-1.5">
                    <input
                      value={manualUserId}
                      onChange={(e) => setManualUserId(e.target.value)}
                      placeholder="User ID"
                      className="ann-input !w-24 !h-8 text-xs"
                    />
                    <button
                      type="button"
                      onClick={handleAddManualUser}
                      className="h-8 px-2.5 rounded-lg bg-[var(--fill)] text-xs ann-hover-fill"
                    >
                      +
                    </button>
                  </div>
                </div>
                {scopeUsers.length === 0 ? (
                  <div className="text-xs text-[var(--text-3)]">
                    {t.noUsersSelected}
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {scopeUsers.map((u) => (
                      <span
                        key={u.userid}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--primary-soft)] text-[var(--primary-text)] text-xs"
                      >
                        {u.nickname}
                        <button
                          type="button"
                          onClick={() =>
                            setScopeUsers((prev) =>
                              prev.filter((item) => item.userid !== u.userid),
                            )
                          }
                          className="hover:opacity-75"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Attachments */}
          <div className="rounded-xl bg-[var(--block)] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-medium text-[var(--text-2)] flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5" />
                {t.fieldAttachments}
              </div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                onChange={handleFileUpload}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="h-8 px-3 rounded-lg bg-[var(--fill-button)] text-xs font-medium flex items-center gap-1.5 ann-hover-fill"
              >
                <Upload className="w-3.5 h-3.5" />
                {uploading ? t.uploading : t.uploadAttachment}
              </button>
            </div>
            <p className="text-[11px] text-[var(--text-3)]">{t.attachmentHint}</p>
            {attachments.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--block-2)] text-xs"
                  >
                    <span className="truncate flex-1 font-medium">{att.name}</span>
                    <span className="text-[var(--text-3)] shrink-0">
                      {formatFileSize(att.size)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAttachments((prev) => prev.filter((x) => x.id !== att.id))
                      }
                      className="text-[var(--danger-text)] p-1 rounded ann-hover-fill"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Options & Schedule */}
          <div className="rounded-xl bg-[var(--block)] p-4 space-y-3">
            <div className="text-xs font-medium text-[var(--text-2)]">
              {t.fieldOptions}
            </div>
            {[
              { label: t.optPin, checked: isPinned, toggle: () => setIsPinned((v) => !v) },
              {
                label: t.optRequireAck,
                checked: requireAck,
                toggle: () => setRequireAck((v) => !v),
              },
              {
                label: t.optWatermark,
                checked: watermarkEnabled,
                toggle: () => setWatermarkEnabled((v) => !v),
              },
              {
                label: t.optComments,
                checked: commentsEnabled,
                toggle: () => setCommentsEnabled((v) => !v),
              },
              {
                label: t.optPublic,
                checked: publicEnabled,
                toggle: () => setPublicEnabled((v) => !v),
              },
            ].map((item) => (
              <div
                key={item.label}
                className="flex items-center justify-between gap-3 text-sm"
              >
                <span>{item.label}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={item.checked}
                  onClick={item.toggle}
                  className="ann-switch"
                />
              </div>
            ))}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-[var(--separator)]">
              <div>
                <label className="block text-xs text-[var(--text-2)] mb-1">
                  {t.fieldScheduledAt}
                </label>
                <input
                  type="datetime-local"
                  value={scheduledAt}
                  onChange={(e) => setScheduledAt(e.target.value)}
                  className="ann-input"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--text-2)] mb-1">
                  {t.fieldExpiresAt}
                </label>
                <input
                  type="datetime-local"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  className="ann-input"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Sticky Footer */}
        <div
          className="px-4 py-3 bg-[var(--block)] border-t border-[var(--separator)] flex flex-wrap items-center justify-end gap-2"
          style={{ paddingBottom: 'calc(12px + var(--safe-bottom))' }}
        >
          {activeEditing?.status === 'published' ? (
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSubmit('published')}
              className="h-9 px-4 rounded-lg bg-[var(--brand)] text-white text-sm font-medium ann-hover-primary"
            >
              {t.saveChanges}
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSubmit('draft')}
                className="h-9 px-3.5 rounded-lg bg-[var(--fill-button)] text-sm font-medium ann-hover-fill"
              >
                {t.saveDraft}
              </button>
              {scheduledAt && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleSubmit('scheduled')}
                  className="h-9 px-3.5 rounded-lg bg-[var(--info-soft)] text-[var(--info-text)] text-sm font-medium"
                >
                  {t.saveSchedule}
                </button>
              )}
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleSubmit('published')}
                className="h-9 px-4 rounded-lg bg-[var(--brand)] text-white text-sm font-medium ann-hover-primary"
              >
                {t.publishNow}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
