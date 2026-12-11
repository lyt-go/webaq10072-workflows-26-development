import type { CheckBasis, ReleaseScope } from './ledger'

export type ReferenceDocument = {
  documentKind: 'handover-release-reference'
  version: 1
  issuedAt: string
  materialId?: string
  materialTitle: string
  materialKind?: string
  revision: number
  scope: ReleaseScope
  state: string
  body: string
  fingerprint?: string
  releasedAt?: string
  fileName?: string
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 读取离线“原核发资料”文件（handover-release-reference.json）。 */
export async function readReleaseReference(file: File): Promise<ReferenceDocument> {
  if (file.size > 1024 * 1024) throw new Error('核发参照文件不能超过 1 MiB')
  let value: unknown
  try { value = JSON.parse(await file.text()) }
  catch { throw new Error('核发参照文件内容无法读取为 JSON') }
  if (!record(value) || value.documentKind !== 'handover-release-reference' || value.version !== 1
      || !record(value.material) || !record(value.revision)) {
    throw new Error('未识别的原核发资料格式')
  }
  const material = value.material
  const revision = value.revision
  const materialTitle = typeof material.title === 'string' && material.title.trim() ? material.title.trim() : ''
  const body = typeof revision.body === 'string' ? revision.body.trim() : ''
  const number = revision.number
  if (!materialTitle || !body || body.length > 60000
      || typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) {
    throw new Error('核发参照缺少有效标题、正文或版次')
  }
  const scope: ReleaseScope = revision.scope === '内部' ? '内部' : '公开'
  const fingerprint = typeof revision.fingerprint === 'string' && /^[0-9a-f]{16}$/.test(revision.fingerprint)
    ? revision.fingerprint : undefined
  return {
    documentKind: 'handover-release-reference',
    version: 1,
    issuedAt: typeof value.issuedAt === 'string' && Number.isFinite(Date.parse(value.issuedAt)) ? value.issuedAt : nowIso(),
    materialId: typeof material.id === 'string' ? material.id : undefined,
    materialTitle,
    materialKind: typeof material.kind === 'string' ? material.kind : undefined,
    revision: number,
    scope,
    state: typeof revision.state === 'string' ? revision.state : '已核发',
    body,
    fingerprint,
    releasedAt: typeof revision.releasedAt === 'string' ? revision.releasedAt : undefined,
    fileName: file.name,
  }
}

function nowIso(): string {
  return new Date().toISOString()
}

/** 把离线参照文件转换成复核时登记的“采用依据”。 */
export function basisFromReference(doc: ReferenceDocument): CheckBasis {
  return {
    sourceKind: '核发资料文件',
    title: doc.materialTitle,
    revision: doc.revision,
    scope: doc.scope,
    fingerprint: doc.fingerprint ?? '',
    body: doc.body,
    materialId: doc.materialId,
    fileName: doc.fileName,
    obtainedAt: doc.releasedAt ?? doc.issuedAt,
  }
}
