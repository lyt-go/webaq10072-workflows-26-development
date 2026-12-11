<script setup lang="ts">
import { computed, ref } from 'vue'
import { materialKinds, publicCatalog } from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'

const { ledger, notice, error, run } = useLedger()
const kind = ref('全部')
const available = computed(() => publicCatalog(ledger.value).filter(r => kind.value === '全部' || r.kind === kind.value))
const internalCount = computed(() => ledger.value.materials.flatMap(m => m.revisions)
  .filter(r => r.state === '已核发' && r.scope === '内部').length)
async function exportCatalog() {
  const { downloadJson } = await import('@/handover/download')
  run(() => downloadJson('released-materials.json', {
    documentKind: 'public-catalog',
    version: 1,
    exportedAt: new Date().toISOString(),
    scope: '公开',
    materials: available.value,
  }), '已生成公开清单（仅含公开范围版本）')
}
</script>

<template>
  <section class="page handover-page">
    <header class="page-head">
      <div>
        <h2>发布目录</h2>
        <p class="page-desc">只浏览按公开范围核发的版本并下载本次筛选范围的公开清单；内部版本不进入本目录与公开文件。</p>
      </div>
      <button class="btn primary" type="button" data-testid="public-catalog-download" @click="exportCatalog">下载公开清单</button>
    </header>
    <label>材料类别 <select v-model="kind" data-testid="public-kind-filter"><option>全部</option><option v-for="name in materialKinds" :key="name">{{ name }}</option></select></label>
    <p v-if="internalCount" class="catalog-scope-note" data-testid="internal-excluded-note">
      另有 {{ internalCount }} 个内部核发版本仅在内部交接中流转，已按核发范围排除。
    </p>
    <article v-for="(item, index) in available" :key="`${item.materialId}-${item.version}-${index}`" class="handover-card" :data-testid="`catalog-item-${item.version}`">
      <h3>
        {{ item.title }} · 第 {{ item.version }} 版
        <span class="scope-tag scope-public" data-testid="catalog-scope">公开范围</span>
      </h3>
      <p>{{ item.kind }}</p>
      <div class="handover-body" data-testid="catalog-body">{{ item.body }}</div>
    </article>
    <p v-if="!available.length" data-testid="catalog-empty">暂无公开已核发材料</p>
    <p v-if="notice" role="status" data-testid="public-notice">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text" data-testid="public-error">{{ error }}</p>
  </section>
</template>
