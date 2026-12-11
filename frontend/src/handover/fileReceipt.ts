import type { ReleaseScope } from './ledger'

export type ReceiptDocument = {
  materialTitle: string
  body: string
  revision: number
  receivedAt: string
  kind?: string
  scope?: ReleaseScope
  fingerprint?: string
  materialId?: string
  handoverId?: string
  desk?: string
  state?: string
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function asTrimmedString(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text && text.length <= max ? text : undefined
}

/**
 * 读取下载的内部回执（handover-receipt.json 的交接信封）。
 * 核心字段（标题/当次实收正文/版次/领取时间）必须有效；范围与指纹等新字段宽容读取，
 * 以便旧回执文件仍能打开复核。
 */
export async function readReceipt(file: File): Promise<ReceiptDocument> {
  if (file.size > 1024 * 1024) throw new Error('回执文件不能超过 1 MiB')
  let value: unknown
  try { value = JSON.parse(await file.text()) }
  catch { throw new Error('回执文件内容无法读取为 JSON') }
  if (!record(value) || value.version !== 1 || !record(value.receipt)) throw new Error('未识别的回执格式')
  const envelope = value
  const r = value.receipt
  const materialTitle = asTrimmedString(r.materialTitle, 80)
  const body = typeof r.body === 'string' ? r.body.trim() : ''
  const revision = r.revision
  const receivedAt = typeof r.receivedAt === 'string' ? r.receivedAt : ''
  if (!materialTitle || !body || body.length > 60000
      || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1
      || !Number.isFinite(Date.parse(receivedAt))) {
    throw new Error('回执缺少有效标题、正文、版本或领取时间')
  }
  const scope = r.scope === '内部' || r.scope === '公开' ? r.scope : undefined
  const fingerprint = typeof r.fingerprint === 'string' && /^[0-9a-f]{16}$/.test(r.fingerprint) ? r.fingerprint : undefined
  return {
    materialTitle,
    body,
    revision,
    receivedAt,
    kind: asTrimmedString(r.kind, 20),
    scope,
    fingerprint,
    materialId: asTrimmedString(envelope.materialId, 100),
    handoverId: asTrimmedString(envelope.id, 100),
    desk: asTrimmedString(envelope.desk, 20),
    state: asTrimmedString(envelope.state, 20),
  }
}
