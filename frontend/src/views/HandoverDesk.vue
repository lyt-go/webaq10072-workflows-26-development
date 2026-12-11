<script setup lang="ts">
import { computed, ref } from 'vue'
import { internalReceipt, receivingDesks, receiveHandover, resolveHandover, releaseReferenceDocument, type Desk, type Handover } from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'

const { ledger, notice, error, run } = useLedger()
const desk = ref<Desk>('早班')
const selected = ref('')
const explanation = ref('')
const transfers = computed(() => ledger.value.handovers.filter(r => r.desk === desk.value))
const active = computed(() => transfers.value.find(r => r.id === selected.value))
const title = (key: string) => ledger.value.materials.find(r => r.id === key)?.title ?? '已归档材料'

function scopeOf(handover: Handover): string | undefined {
  return ledger.value.materials
    .find(m => m.id === handover.materialId)?.revisions
    .find(r => r.number === handover.revision)?.scope
}
const activeScope = computed(() => (active.value ? scopeOf(active.value) : undefined))

function resolve(next: '已办结' | '已退回') {
  if (run(() => { resolveHandover(selected.value, next, explanation.value); return true }, '办理结果已登记')) explanation.value = ''
}

async function exportReceipt() {
  const { downloadJson } = await import('@/handover/download')
  run(() => downloadJson('handover-receipt.json', internalReceipt(ledger.value, selected.value)), '内部回执已生成（含当次实收正文与版次范围）')
}

async function exportReference() {
  const { downloadJson } = await import('@/handover/download')
  run(() => {
    const handover = active.value
    if (!handover) throw new Error('请先选择本次交接')
    const doc = releaseReferenceDocument(ledger.value, handover.materialId, handover.revision)
    downloadJson('handover-release-reference.json', doc)
    return true
  }, '原核发参照已生成，可交接班席在回执复核中载入')
}
</script>

<template>
  <section class="page handover-page">
    <header class="page-head"><div><h2>接班办理</h2><p class="page-desc">领取已核发材料、核对实收正文，再办结或退回；领取后下载的内部回执保留当次确切正文与核发范围。</p></div></header>
    <label>值守席 <select v-model="desk" @change="selected = ''; explanation = ''" data-testid="handover-desk-select"><option v-for="name in receivingDesks" :key="name">{{ name }}</option></select></label>
    <ul class="handover-list">
      <li v-for="item in transfers" :key="item.id">
        <button class="btn" type="button" :data-testid="`handover-item-${item.id}`" @click="selected = item.id; explanation = ''">
          {{ title(item.materialId) }} · 第 {{ item.revision }} 版
          <span v-if="scopeOf(item) === '内部'" class="scope-tag scope-internal">内部</span>
          <span v-else-if="scopeOf(item) === '公开'" class="scope-tag scope-public">公开</span>
        </button>
        <span>{{ item.state }}</span>
      </li>
      <li v-if="!transfers.length">这个席位暂无交接</li>
    </ul>
    <section v-if="active" class="handover-card" aria-label="本次交接" data-testid="active-handover">
      <h3>
        {{ title(active.materialId) }} · {{ active.state }}
        <span v-if="activeScope === '内部'" class="scope-tag scope-internal" data-testid="active-scope">内部范围 · 内部值守</span>
        <span v-else-if="activeScope === '公开'" class="scope-tag scope-public" data-testid="active-scope">公开范围</span>
      </h3>
      <button v-if="active.state === '待领取'" class="btn primary" type="button" data-testid="receive-button" @click="run(() => receiveHandover(selected), '已领取材料')">领取材料</button>
      <template v-if="active.receipt">
        <h4>第 {{ active.receipt.revision }} 版实收正文（{{ active.receipt.scope }}范围）</h4>
        <p class="handover-body" data-testid="received-body">{{ active.receipt.body }}</p>
        <p class="receipt-meta" data-testid="receipt-meta">
          领取时间 {{ new Date(active.receipt.receivedAt).toLocaleString() }} · 正文指纹
          <code>{{ active.receipt.fingerprint.slice(0, 12) }}</code>
        </p>
        <p v-if="active.receipt.source">来源 {{ active.receipt.source.title }} · {{ active.receipt.source.state }}</p>
        <p v-if="active.receipt.resolution">办理说明 {{ active.receipt.resolution }}</p>
        <div class="release-actions">
          <button class="btn primary" type="button" data-testid="download-receipt" @click="exportReceipt">下载内部回执</button>
          <button class="btn" type="button" data-testid="download-release-reference" @click="exportReference">下载原核发参照</button>
        </div>
      </template>
      <div v-if="active.state === '已领取'" class="handover-form">
        <label>办理说明 <input v-model="explanation" maxlength="300" data-testid="resolve-note" /></label>
        <div class="release-actions">
          <button class="btn primary" type="button" data-testid="resolve-done" @click="resolve('已办结')">办结交接</button>
          <button class="btn" type="button" data-testid="resolve-return" @click="resolve('已退回')">退回交接</button>
        </div>
      </div>
    </section>
    <p v-if="notice" role="status" data-testid="desk-notice">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text" data-testid="desk-error">{{ error }}</p>
  </section>
</template>
