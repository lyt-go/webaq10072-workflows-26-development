import { listRows } from '@/data/local-store'
import { MODULE_BY_KEY } from '@/data/modules'

export const materialKinds = ['简报正文', '离线摘录', '发布清单'] as const
export const receivingDesks = ['早班', '晚班', '发布值守'] as const
// 核发范围按版本区分：公开版进入发布目录与公开清单；内部版只走内部交接，永不进入公开目录。
export const releaseScopes = ['公开', '内部'] as const
export type MaterialKind = typeof materialKinds[number]
export type Desk = typeof receivingDesks[number]
export type ReleaseScope = typeof releaseScopes[number]
export type RevisionState = '草稿' | '已核发' | '已撤回'

type Source = { module: string; row: number; title: string; state: string }
type Material = { id: string; title: string; kind: MaterialKind; revisions: Revision[] }
export type Revision = {
  number: number
  body: string
  createdAt: string
  state: RevisionState
  /** 核发范围；草稿尚未核发时为空，核发时按版本写入。旧数据缺省按公开处理。 */
  scope?: ReleaseScope
  releasedAt?: string
  fingerprint?: string
  source?: Source
}
export type Handover = {
  id: string
  materialId: string
  revision: number
  desk: Desk
  state: '待领取' | '已领取' | '已办结' | '已退回'
  createdAt: string
  receipt?: Receipt
}
export type Receipt = {
  materialTitle: string
  body: string
  kind: MaterialKind
  revision: number
  scope: ReleaseScope
  fingerprint: string
  source?: Source
  receivedAt: string
  resolution?: string
}
export type CheckResult = '相符' | '有出入' | '待核'
/** 一次核对实际采用的参照依据：来自本地台账或离线核发资料文件。 */
export type CheckBasis = {
  sourceKind: '本地台账' | '核发资料文件'
  title: string
  revision: number
  scope: ReleaseScope
  fingerprint: string
  body: string
  materialId?: string
  fileName?: string
  obtainedAt: string
}
export type ReceiptCheck = {
  id: string
  /** 同一回执（标题/版次/范围/正文指纹）的稳定复核键，待核与后续相符沿它续办。 */
  receiptKey: string
  /** 回执所属交接单 id（回执信封 id），有则记录，便于沿原交接追溯。 */
  handoverId?: string
  receiptTitle: string
  receiptRevision: number
  receiptScope: ReleaseScope
  receiptFingerprint: string
  result: CheckResult
  note: string
  checkedAt: string
  /** 记为相符时实际采用的参照；待核/未取得依据时为空。 */
  basis?: CheckBasis
  /** 本次结论所延续的上一条待核记录。 */
  continuesCheckId?: string
}
type Event = { id: string; at: string; action: string; target: string; desk?: Desk }
type Ledger = { version: 1; materials: Material[]; handovers: Handover[]; events: Event[]; checks: ReceiptCheck[] }

const storageKey = 'inject-filter-desk:handover:v1'
const now = () => new Date().toISOString()
const id = () => globalThis.crypto?.randomUUID?.() ?? `local-${Date.now()}-${Math.random().toString(36).slice(2)}`

/** 稳定的同步内容指纹（cyrb53），用于把回执与核发参照绑定到同一次确切正文。 */
export function contentFingerprint(parts: Array<string | number | null | undefined>): string {
  const text = parts.map(part => String(part ?? '')).join('\u0000')
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const low = (h2 >>> 0).toString(16).padStart(8, '0')
  const high = (h1 >>> 0).toString(16).padStart(8, '0')
  return `${low}${high}`
}

export function normalizeScope(value: unknown): ReleaseScope {
  return value === '内部' ? '内部' : '公开'
}

export function revisionFingerprint(title: string, kind: string, revision: number, scope: ReleaseScope, body: string): string {
  return contentFingerprint([title, kind, revision, scope, body.trim()])
}

function emptyLedger(): Ledger {
  return { version: 1, materials: [], handovers: [], events: [], checks: [] }
}

/** 兼容第 1 版台账：旧的已核发版本没有范围字段，按公开范围迁移。 */
function migrate(ledger: Ledger): void {
  for (const material of ledger.materials) {
    for (const revision of material.revisions) {
      if (revision.state === '已核发' && !revision.scope) revision.scope = '公开'
      if (revision.scope !== '公开' && revision.scope !== '内部') revision.scope = '公开'
      if (!revision.fingerprint) {
        revision.fingerprint = revisionFingerprint(material.title, material.kind, revision.number,
          normalizeScope(revision.scope), revision.body)
      }
    }
  }
  for (const handover of ledger.handovers) {
    const receipt = handover.receipt
    if (!receipt) continue
    const material = ledger.materials.find(item => item.id === handover.materialId)
    const revision = material?.revisions.find(item => item.number === handover.revision)
    receipt.scope = normalizeScope(receipt.scope ?? revision?.scope)
    if (!receipt.fingerprint) {
      receipt.fingerprint = revisionFingerprint(receipt.materialTitle, receipt.kind ?? material?.kind ?? '',
        receipt.revision, receipt.scope, receipt.body)
    }
  }
  for (const check of ledger.checks) {
    if (!check.receiptKey) {
      check.receiptScope = normalizeScope(check.receiptScope)
      check.receiptFingerprint = check.receiptFingerprint || contentFingerprint([check.receiptTitle, check.receiptRevision, check.receiptScope])
      check.receiptKey = `rcpt-${check.receiptFingerprint}`
    }
    if (!check.result) check.result = '待核'
  }
}

export function readLedger(): Ledger {
  const data = localStorage.getItem(storageKey)
  if (!data) return emptyLedger()
  let loaded: Partial<Ledger>
  try {
    loaded = JSON.parse(data) as Partial<Ledger>
  } catch {
    throw new Error('交接台账格式无法读取')
  }
  if (loaded.version !== 1 || !Array.isArray(loaded.materials) || !Array.isArray(loaded.handovers) || !Array.isArray(loaded.events)) {
    throw new Error('交接台账格式无法读取')
  }
  const ledger: Ledger = {
    version: 1,
    materials: loaded.materials,
    handovers: loaded.handovers,
    events: loaded.events,
    checks: Array.isArray(loaded.checks) ? loaded.checks : [],
  }
  migrate(ledger)
  return ledger
}

function update<T>(operation: (ledger: Ledger) => T): T {
  const ledger = readLedger()
  const result = operation(ledger)
  localStorage.setItem(storageKey, JSON.stringify(ledger))
  return result
}

function append(ledger: Ledger, action: string, target: string, desk?: Desk) {
  ledger.events.push({ id: id(), at: now(), action, target, desk })
}

function materialAt(ledger: Ledger, key: string) {
  const item = ledger.materials.find(r => r.id === key)
  if (!item) throw new Error('没有找到此材料')
  return item
}

function revisionAt(item: Material, number: number) {
  const revision = item.revisions.find(r => r.number === number)
  if (!revision) throw new Error('没有找到此材料版本')
  return revision
}

function handoverAt(ledger: Ledger, key: string) {
  const item = ledger.handovers.find(r => r.id === key)
  if (!item) throw new Error('没有找到此交接')
  return item
}

export function listSourceRecords() {
  return ['filter', 'whitelist', 'sanitize', 'batch'].flatMap(module => {
    const info = MODULE_BY_KEY.get(module)
    return info ? listRows(module).map(row => ({ module, row: row.id, title: `${info.name} · ${row[info.fields[0]]}`, state: row.status })) : []
  })
}

function makeRevision(number: number, body: string, source?: Source): Revision {
  const text = body.trim()
  if (!text || text.length > 60000) throw new Error('正文须为 1 至 60000 字符')
  return { number, body: text, createdAt: now(), state: '草稿', source }
}

export function registerMaterial(title: string, kind: MaterialKind, body: string, source?: Source) {
  const label = title.trim()
  if (!label || label.length > 80) throw new Error('标题须为 1 至 80 字符')
  if (!materialKinds.includes(kind)) throw new Error('材料类别无效')
  return update(ledger => {
    const item = { id: id(), title: label, kind, revisions: [makeRevision(1, body, source)] }
    ledger.materials.push(item)
    append(ledger, '登记材料', item.id)
    return item.id
  })
}

export function reviseMaterial(key: string, body: string, source?: Source) {
  return update(ledger => {
    const item = materialAt(ledger, key)
    const number = item.revisions[item.revisions.length - 1].number + 1
    item.revisions.push(makeRevision(number, body, source))
    append(ledger, '登记修订', item.id)
  })
}

/**
 * 按版本核发：scope 决定核发范围。
 * - 公开：进入发布目录与公开清单；
 * - 内部：仅可送内部值守席交接，publicCatalog 永远不返回该版本。
 */
export function changeRelease(key: string, number: number, next: '已核发' | '已撤回', scope?: ReleaseScope) {
  return update(ledger => {
    const item = materialAt(ledger, key)
    const revision = revisionAt(item, number)
    if (next === '已核发') {
      if (revision.state !== '草稿') throw new Error('只能核发草稿版本')
      const chosen = normalizeScope(scope)
      revision.state = '已核发'
      revision.scope = chosen
      revision.releasedAt = now()
      revision.fingerprint = revisionFingerprint(item.title, item.kind, number, chosen, revision.body)
      append(ledger, chosen === '内部' ? '内部核发' : '公开核发', key)
    } else {
      if (revision.state !== '已核发') throw new Error('只能撤回已核发版本')
      revision.state = '已撤回'
      append(ledger, '撤回核发', key)
    }
  })
}

export function dispatchMaterial(key: string, number: number, desk: Desk) {
  if (!receivingDesks.includes(desk)) throw new Error('接班席无效')
  return update(ledger => {
    const item = materialAt(ledger, key)
    const revision = revisionAt(item, number)
    if (revision.state !== '已核发') throw new Error('该版本当前未核发')
    const transfer: Handover = { id: id(), materialId: key, revision: number, desk, state: '待领取', createdAt: now() }
    ledger.handovers.push(transfer)
    append(ledger, '送交接班席', transfer.id, desk)
    return transfer.id
  })
}

export function receiveHandover(key: string) {
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state !== '待领取') throw new Error('此交接已经受理')
    const material = materialAt(ledger, handover.materialId)
    const revision = revisionAt(material, handover.revision)
    if (revision.state !== '已核发') throw new Error('材料已失去领取资格')
    const scope = normalizeScope(revision.scope)
    handover.receipt = {
      materialTitle: material.title,
      body: revision.body,
      revision: revision.number,
      kind: material.kind,
      scope,
      fingerprint: revision.fingerprint ?? revisionFingerprint(material.title, material.kind, revision.number, scope, revision.body),
      source: revision.source,
      receivedAt: now(),
    }
    handover.state = '已领取'
    append(ledger, '领取材料', key, handover.desk)
  })
}

export function resolveHandover(key: string, next: '已办结' | '已退回', explanation: string) {
  const reason = explanation.trim()
  if (!reason || reason.length > 300) throw new Error('办理说明须为 1 至 300 字符')
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state !== '已领取' || !handover.receipt) throw new Error('只有已领取的交接可以办结或退回')
    handover.state = next
    handover.receipt.resolution = reason
    append(ledger, next === '已办结' ? '办结交接' : '退回交接', key, handover.desk)
  })
}

export type PublicCatalogItem = {
  title: string
  kind: MaterialKind
  version: number
  scope: '公开'
  body: string
  materialId: string
  fingerprint: string
}

/** 公开目录/公开清单只包含按公开范围核发的版本；内部版本一律剔除。 */
export function publicCatalog(ledger: Ledger): PublicCatalogItem[] {
  return ledger.materials.flatMap(material => material.revisions
    .filter(r => r.state === '已核发' && normalizeScope(r.scope) === '公开')
    .map(revision => ({
      title: material.title,
      kind: material.kind,
      version: revision.number,
      scope: '公开' as const,
      body: revision.body,
      materialId: material.id,
      fingerprint: revision.fingerprint ?? revisionFingerprint(material.title, material.kind, revision.number, '公开', revision.body),
    })))
}

/** 回执复核可选的本地参照：包含公开与内部所有已核发版本，并带来源范围与指纹。 */
export function localReferences(ledger: Ledger): CheckBasis[] {
  return ledger.materials.flatMap(material => material.revisions
    .filter(r => r.state === '已核发')
    .map(revision => {
      const scope = normalizeScope(revision.scope)
      return {
        sourceKind: '本地台账' as const,
        title: material.title,
        revision: revision.number,
        scope,
        fingerprint: revision.fingerprint ?? revisionFingerprint(material.title, material.kind, revision.number, scope, revision.body),
        body: revision.body,
        materialId: material.id,
        obtainedAt: revision.releasedAt ?? revision.createdAt,
      }
    }))
}

export type ReleaseReferenceDocument = {
  documentKind: 'handover-release-reference'
  version: 1
  issuedAt: string
  material: { id: string; title: string; kind: MaterialKind }
  revision: {
    number: number
    scope: ReleaseScope
    state: '已核发'
    body: string
    fingerprint: string
    releasedAt?: string
  }
}

/** 导出某次核发版本的“原核发资料”，供没有内发台账的接班席离线载入核对。 */
export function releaseReferenceDocument(ledger: Ledger, key: string, number: number): ReleaseReferenceDocument {
  const item = materialAt(ledger, key)
  const revision = revisionAt(item, number)
  if (revision.state !== '已核发') throw new Error('只能导出已核发版本的原核发资料')
  const scope = normalizeScope(revision.scope)
  return {
    documentKind: 'handover-release-reference',
    version: 1,
    issuedAt: now(),
    material: { id: item.id, title: item.title, kind: item.kind },
    revision: {
      number: revision.number,
      scope,
      state: '已核发',
      body: revision.body,
      fingerprint: revision.fingerprint ?? revisionFingerprint(item.title, item.kind, number, scope, revision.body),
      releasedAt: revision.releasedAt,
    },
  }
}

export function internalReceipt(ledger: Ledger, key: string) {
  const handover = handoverAt(ledger, key)
  if (!handover.receipt) throw new Error('尚无领取凭据')
  return { documentKind: 'handover-receipt' as const, version: 1 as const, ...handover }
}

export type ReceiptReviewInput = {
  materialTitle: string
  body: string
  revision: number
  kind?: string
  scope?: ReleaseScope | string
  fingerprint?: string
  handoverId?: string
}

export type ReviewOutcome = {
  check: ReceiptCheck
  /** 请求相符但缺少一致依据时，实际落为待核。 */
  downgraded: boolean
  reason: string
}

function receiptIdentity(receipt: ReceiptReviewInput) {
  const scope = normalizeScope(receipt.scope)
  const fingerprint = receipt.fingerprint
    || contentFingerprint([receipt.materialTitle, receipt.kind ?? '', receipt.revision, scope, receipt.body.trim()])
  return { scope, fingerprint, receiptKey: `rcpt-${fingerprint}` }
}

/** 回执与参照必须在标题、版次、核发范围、确切正文（及指纹）上全部一致。 */
export function basisMatchesReceipt(receipt: ReceiptReviewInput, basis: Pick<CheckBasis, 'title' | 'revision' | 'scope' | 'fingerprint' | 'body'>): boolean {
  const identity = receiptIdentity(receipt)
  if (basis.title.trim() !== receipt.materialTitle.trim()) return false
  if (basis.revision !== receipt.revision) return false
  if (basis.scope !== identity.scope) return false
  if (basis.body !== receipt.body) return false
  if (receipt.fingerprint && basis.fingerprint && receipt.fingerprint !== basis.fingerprint) return false
  return true
}

function mismatchReason(receipt: ReceiptReviewInput, basis: Pick<CheckBasis, 'title' | 'revision' | 'scope' | 'body'>): string {
  const identity = receiptIdentity(receipt)
  const problems: string[] = []
  if (basis.title.trim() !== receipt.materialTitle.trim()) problems.push(`标题不同（参照为“${basis.title}”）`)
  if (basis.revision !== receipt.revision) problems.push(`版次不同（参照是第 ${basis.revision} 版，回执是第 ${receipt.revision} 版）`)
  if (basis.scope !== identity.scope) problems.push(`核发范围不同（参照为${basis.scope}，回执为${identity.scope}）`)
  if (basis.body !== receipt.body) problems.push('正文与回执当次实收内容不一致')
  return problems.join('；') || '参照与回执不一致'
}

function latestPendingFor(ledger: Ledger, receiptKey: string): ReceiptCheck | undefined {
  return ledger.checks.filter(check => check.receiptKey === receiptKey && check.result === '待核').slice(-1)[0]
}

/**
 * 登记回执复核结论。
 * 请求“相符”时必须携带与本回执逐字一致的本次参照依据；否则只能落为“待核”，
 * 并沿同一 receiptKey 保留续办线索。待核备齐原核发资料后可再次提交相符。
 */
export function submitReceiptReview(input: {
  receipt: ReceiptReviewInput
  requested: '相符' | '有出入'
  note?: string
  basis?: CheckBasis | null
}): ReviewOutcome {
  const rawNote = (input.note ?? '').trim()
  if (rawNote.length > 300) throw new Error('核对说明须为 0 至 300 字符')
  const identity = receiptIdentity(input.receipt)
  return update(ledger => {
    const previousPending = latestPendingFor(ledger, identity.receiptKey)
    const base = {
      id: id(),
      receiptKey: identity.receiptKey,
      handoverId: input.receipt.handoverId,
      receiptTitle: input.receipt.materialTitle.trim(),
      receiptRevision: input.receipt.revision,
      receiptScope: identity.scope,
      receiptFingerprint: identity.fingerprint,
      checkedAt: now(),
      continuesCheckId: previousPending?.id,
    }
    if (input.requested === '相符' && input.basis && basisMatchesReceipt(input.receipt, input.basis)) {
      const note = rawNote || `已对照本次取得的${input.basis.scope}第 ${input.basis.revision} 版参照，实收正文一致`
      const check: ReceiptCheck = { ...base, result: '相符', note, basis: input.basis }
      ledger.checks.push(check)
      append(ledger, '回执核对相符', check.id)
      return { check, downgraded: false, reason: '' }
    }
    if (input.requested === '相符') {
      const reason = input.basis
        ? `所选参照不能证明本回执：${mismatchReason(input.receipt, input.basis)}`
        : '尚未取得与本回执版次、范围和实收正文一致的原核发参照'
      const note = rawNote || `${reason}，暂记待核；备齐原核发资料后沿同一回执继续核对`
      const check: ReceiptCheck = { ...base, result: '待核', note }
      ledger.checks.push(check)
      append(ledger, '回执核对待核', check.id)
      return { check, downgraded: true, reason }
    }
    const note = rawNote || '复核发现回执与所选参照存在出入'
    const check: ReceiptCheck = { ...base, result: '有出入', note, basis: input.basis ?? undefined }
    ledger.checks.push(check)
    append(ledger, '回执核对有出入', check.id)
    return { check, downgraded: false, reason: '' }
  })
}

/** 显式登记一条待核（例如接班席确认本次参照尚未取得）。 */
export function markReceiptPending(receipt: ReceiptReviewInput, note?: string): ReviewOutcome {
  return submitReceiptReview({ receipt, requested: '相符', note, basis: null })
}
