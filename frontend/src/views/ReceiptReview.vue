<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  basisMatchesReceipt, contentFingerprint, localReferences, normalizeScope,
  submitReceiptReview, type CheckBasis, type CheckResult, type ReceiptCheck,
} from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'
import type { ReceiptDocument } from '@/handover/fileReceipt'
import { basisFromReference, readReleaseReference, type ReferenceDocument } from '@/handover/referenceFile'

const { ledger, notice, error, run } = useLedger()
const receipt = ref<ReceiptDocument | null>(null)
const referenceDoc = ref<ReferenceDocument | null>(null)
const selectedKey = ref('')
const note = ref('')
let receiptLoad = 0
let referenceLoad = 0

type Choice = { key: string; basis: CheckBasis; label: string; testid: string }

function fmtTime(value: string): string {
  const time = Date.parse(value)
  return Number.isFinite(time) ? new Date(time).toLocaleString() : value
}

const receiptKey = computed(() => {
  const doc = receipt.value
  if (!doc) return ''
  const scope = normalizeScope(doc.scope)
  const fingerprint = doc.fingerprint
    || contentFingerprint([doc.materialTitle, doc.kind ?? '', doc.revision, scope, doc.body])
  return `rcpt-${fingerprint}`
})

const priorChecks = computed<ReceiptCheck[]>(() =>
  ledger.value.checks.filter(item => item.receiptKey === receiptKey.value).slice().reverse())
const latestPrior = computed(() => priorChecks.value[0])

const localChoices = computed<Choice[]>(() => localReferences(ledger.value).map(basis => ({
  key: `local:${basis.materialId ?? 'unknown'}:${basis.revision}:${basis.fingerprint.slice(0, 12)}`,
  basis,
  label: `本地台账参照 · 《${basis.title}》· 第 ${basis.revision} 版 · ${basis.scope}范围`,
  testid: `reference-option-local-${basis.revision}-${basis.scope}`,
})))

const fileChoice = computed<Choice | null>(() => {
  const doc = referenceDoc.value
  if (!doc) return null
  const basis = basisFromReference(doc)
  return {
    key: `file:${basis.fingerprint || doc.revision}-${doc.fileName ?? 'reference'}`,
    basis,
    label: `载入的核发资料文件 · 《${doc.materialTitle}》· 第 ${doc.revision} 版 · ${doc.scope}范围${doc.fileName ? `（${doc.fileName}）` : ''}`,
    testid: 'reference-option-file',
  }
})

const choices = computed<Choice[]>(() => [...(fileChoice.value ? [fileChoice.value] : []), ...localChoices.value])
const selectedChoice = computed<Choice | null>(() => choices.value.find(choice => choice.key === selectedKey.value) ?? null)

const matchVerdict = computed<{ ok: boolean; text: string } | null>(() => {
  const doc = receipt.value
  const choice = selectedChoice.value
  if (!doc || !choice) return null
  const ok = basisMatchesReceipt(doc, choice.basis)
  if (ok) {
    return { ok: true, text: `比对一致：参照与回执同为《${doc.materialTitle}》第 ${doc.revision} 版${normalizeScope(doc.scope)}范围，正文逐字相同，可据以记为相符。` }
  }
  const problems: string[] = []
  const basis = choice.basis
  if (basis.title.trim() !== doc.materialTitle.trim()) problems.push(`标题不同（参照《${basis.title}》）`)
  if (basis.revision !== doc.revision) problems.push(`版次不同（参照第 ${basis.revision} 版 / 回执第 ${doc.revision} 版）`)
  if (basis.scope !== normalizeScope(doc.scope)) problems.push(`范围不同（参照${basis.scope} / 回执${normalizeScope(doc.scope)}）`)
  if (basis.body !== doc.body) problems.push('正文不一致')
  return { ok: false, text: `不能作为本回执的相符依据：${problems.join('；')}。` }
})

const history = computed(() => ledger.value.checks.slice().reverse())

async function openReceiptFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  const current = ++receiptLoad
  error.value = ''
  notice.value = ''
  receipt.value = null
  referenceDoc.value = null
  selectedKey.value = ''
  if (!file) return
  try {
    const { readReceipt } = await import('@/handover/fileReceipt')
    const next = await readReceipt(file)
    if (current === receiptLoad) {
      receipt.value = next
      notice.value = `已读回回执：《${next.materialTitle}》第 ${next.revision} 版${next.scope ? `（${next.scope}范围）` : ''}的当次实收正文`
    }
  } catch (cause) {
    if (current === receiptLoad) error.value = cause instanceof Error ? cause.message : '回执文件无法打开'
  } finally {
    ;(event.target as HTMLInputElement).value = ''
  }
}

async function openReferenceFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  const current = ++referenceLoad
  error.value = ''
  if (!file) return
  try {
    const next = await readReleaseReference(file)
    if (current === referenceLoad) {
      referenceDoc.value = next
      selectedKey.value = `file:${next.fingerprint || next.revision}-${file.name}`
      notice.value = `已取得本次原核发参照：《${next.materialTitle}》第 ${next.revision} 版${next.scope}范围`
    }
  } catch (cause) {
    if (current === referenceLoad) error.value = cause instanceof Error ? cause.message : '核发参照文件无法打开'
  } finally {
    ;(event.target as HTMLInputElement).value = ''
  }
}

/** 选出本次实际取得的依据：显式选择优先，其次已载入文件，再退到唯一精确匹配的本地参照。 */
function resolveBasis(): CheckBasis | null {
  const doc = receipt.value
  if (!doc) return null
  if (selectedChoice.value) return selectedChoice.value.basis
  if (fileChoice.value) return fileChoice.value.basis
  const exact = localReferences(ledger.value).filter(basis => basisMatchesReceipt(doc, basis))
  if (exact.length === 1) return exact[0]
  return null
}

function complete(requested: '相符' | '有出入') {
  const doc = receipt.value
  if (!doc) {
    error.value = '请先打开下载的内部回执'
    return
  }
  const basis = resolveBasis()
  const outcome = run(() => submitReceiptReview({
    receipt: doc,
    requested,
    note: note.value,
    basis: requested === '相符' ? basis : (selectedChoice.value?.basis ?? basis),
  }), '')
  if (!outcome) return
  note.value = ''
  if (outcome.check.result === '相符') {
    notice.value = `已沿同一回执完成第 ${doc.revision} 版核对，相符依据已登记并保存`
  } else if (outcome.downgraded) {
    notice.value = `${outcome.reason}；本次只能继续待核，备齐原核发资料后可在本回执上继续核对`
  } else {
    notice.value = '核对结果已保存'
  }
}

function markPending() {
  const doc = receipt.value
  if (!doc) {
    error.value = '请先打开下载的内部回执'
    return
  }
  const outcome = run(() => submitReceiptReview({ receipt: doc, requested: '相符', note: note.value, basis: null }), '')
  if (outcome) {
    note.value = ''
    notice.value = '已登记待核；备齐原核发资料后打开同一回执即可继续'
  }
}

function resultClass(result: CheckResult): string {
  if (result === '相符') return 'pass-tag'
  if (result === '有出入') return 'fail-tag'
  return 'warn-tag'
}

function basisSummary(basis: CheckBasis): string {
  const fingerprint = basis.fingerprint ? ` · 指纹 ${basis.fingerprint.slice(0, 12)}` : ''
  const file = basis.fileName ? ` · 文件 ${basis.fileName}` : ''
  return `${basis.sourceKind}《${basis.title}》第 ${basis.revision} 版 · ${basis.scope}范围${file}${fingerprint}`
}
</script>

<template>
  <section class="page handover-page review-page">
    <header class="page-head">
      <div><h2>回执复核</h2><p class="page-desc">打开已领取的内部回执读回当次实收正文，再载入本次确实取得的同版次原核发参照逐字核对；参照未取得或版次范围不符时只能待核。</p></div>
    </header>

    <div class="review-rules" data-testid="review-rules">
      <strong>核对纪律：</strong>
      可公开的第 1 版参照、或原浏览器后来登记的同名修订，都不能替这份内部第 2 版实收办理相符；只有标题、版次、核发范围与正文全部一致的本次参照才可登记相符。
    </div>

    <label class="file-label">打开内部回执 <input type="file" accept="application/json,.json" data-testid="open-receipt" @change="openReceiptFile" /></label>

    <section v-if="receipt" class="handover-card receipt-card" aria-label="回执正文" data-testid="receipt-card">
      <h3>
        {{ receipt.materialTitle }} · 第 {{ receipt.revision }} 版
        <span class="scope-tag" :class="receipt.scope === '内部' ? 'scope-internal' : 'scope-public'" data-testid="receipt-scope">
          {{ receipt.scope === '内部' ? '内部回执' : (receipt.scope === '公开' ? '公开范围' : '范围未标注') }}
        </span>
      </h3>
      <p class="receipt-meta">领取时间 <time :datetime="receipt.receivedAt">{{ fmtTime(receipt.receivedAt) }}</time><template v-if="receipt.fingerprint"> · 正文指纹 <code>{{ receipt.fingerprint.slice(0, 12) }}</code></template></p>
      <h4>回执读回的当次实收正文</h4>
      <p class="handover-body receipt-body" data-testid="receipt-body">{{ receipt.body }}</p>

      <div v-if="latestPrior" class="prior-banner" :class="latestPrior.result === '相符' ? 'prior-ok' : 'prior-pending'" data-testid="prior-status">
        <template v-if="latestPrior.result === '待核'">
          该回执已有<strong>待核</strong>记录（{{ fmtTime(latestPrior.checkedAt) }}）：{{ latestPrior.note }}。备齐原核发资料后在本回执继续核对。
        </template>
        <template v-else-if="latestPrior.result === '相符'">
          该回执已于 {{ fmtTime(latestPrior.checkedAt) }} 登记<strong>相符</strong>，依据：{{ latestPrior.basis ? basisSummary(latestPrior.basis) : '—' }}
        </template>
        <template v-else>该回执已有“有出入”记录（{{ fmtTime(latestPrior.checkedAt) }}）。</template>
      </div>

      <div class="reference-panel" data-testid="reference-panel">
        <h4>本次参照（原核发资料）</h4>
        <label class="file-label">载入原核发参照文件 <input type="file" accept="application/json,.json" data-testid="open-reference" @change="openReferenceFile" /></label>
        <label class="reference-select-label">或选择本浏览器台账中的参照材料
          <select v-model="selectedKey" data-testid="reference-select">
            <option value="">— 请选择本次实际取得的参照 —</option>
            <option v-for="choice in choices" :key="choice.key" :value="choice.key" :data-testid="choice.testid">{{ choice.label }}</option>
          </select>
        </label>
        <div v-if="selectedChoice" class="reference-compare">
          <p class="reference-source" data-testid="selected-basis-summary">采用参照：{{ basisSummary(selectedChoice.basis) }}</p>
          <h5>参照正文</h5>
          <p class="handover-body reference-body" data-testid="reference-body">{{ selectedChoice.basis.body }}</p>
          <p class="match-verdict" :class="matchVerdict?.ok ? 'verdict-ok' : 'verdict-bad'" data-testid="match-verdict">{{ matchVerdict?.text }}</p>
        </div>
        <p v-else class="reference-missing" data-testid="reference-missing">尚未选择或载入本次第 {{ receipt.revision }} 版的原核发参照；此时记为相符只会落为待核。</p>
      </div>

      <label class="review-note-label">核对说明（可不填） <input v-model="note" maxlength="300" data-testid="check-note" placeholder="例如：已在接班席取得内部第 2 版核发资料，逐字一致" /></label>
      <div class="review-actions">
        <button class="btn primary" type="button" data-testid="confirm-match" @click="complete('相符')">记为相符</button>
        <button class="btn" type="button" data-testid="confirm-diff" @click="complete('有出入')">记录出入</button>
        <button class="btn" type="button" data-testid="mark-pending" @click="markPending">记为待核</button>
      </div>
    </section>

    <section aria-label="复核历史" class="review-history">
      <h3>复核记录</h3>
      <ul class="handover-list check-list">
        <li v-for="item in history" :key="item.id" class="check-record" :data-testid="`check-record-${item.id}`">
          <div class="check-head">
            <strong data-testid="check-title">《{{ item.receiptTitle }}》· 第 {{ item.receiptRevision }} 版</strong>
            <span class="scope-tag" :class="item.receiptScope === '内部' ? 'scope-internal' : 'scope-public'" data-testid="check-scope">{{ item.receiptScope }}</span>
            <span class="result-tag" :class="resultClass(item.result)" data-testid="check-result">{{ item.result }}</span>
            <time>{{ fmtTime(item.checkedAt) }}</time>
          </div>
          <p class="check-note">{{ item.note }}</p>
          <details v-if="item.basis" class="basis-detail" data-testid="check-basis">
            <summary>当时实际采用的依据：{{ basisSummary(item.basis) }}</summary>
            <p class="handover-body basis-body">{{ item.basis.body }}</p>
          </details>
          <p v-else-if="item.result === '待核'" class="basis-pending-hint">未绑定相符依据；备齐原核发资料后沿同一回执继续，新结论会关联本条待核。</p>
        </li>
        <li v-if="!history.length">暂无回执核对结果</li>
      </ul>
    </section>
    <p v-if="notice" role="status" data-testid="review-notice">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text" data-testid="review-error">{{ error }}</p>
  </section>
</template>
