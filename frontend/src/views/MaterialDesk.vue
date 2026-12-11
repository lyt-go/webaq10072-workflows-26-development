<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import {
  changeRelease, dispatchMaterial, listSourceRecords, materialKinds, receivingDesks,
  registerMaterial, reviseMaterial, releaseReferenceDocument,
  type Desk, type MaterialKind, type ReleaseScope, type Revision,
} from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'

const { ledger, notice, error, run } = useLedger()
const title = ref('')
const body = ref('')
const kind = ref<MaterialKind>('简报正文')
const source = ref('')
const selected = ref('')
const desk = ref<Desk>('早班')
const keyword = ref('')
const records = ref<ReturnType<typeof listSourceRecords>>([])
// 每个草稿版本各自选择核发范围，做到按版本区分。
const scopeChoice = reactive<Record<string, ReleaseScope>>({})
const materials = computed(() => ledger.value.materials.filter(r => r.title.includes(keyword.value.trim())))
const current = computed(() => ledger.value.materials.find(r => r.id === selected.value))

function scopeKey(itemId: string, revision: Revision) {
  return `${itemId}:${revision.number}`
}
function choiceFor(itemId: string, revision: Revision): ReleaseScope {
  return scopeChoice[scopeKey(itemId, revision)] ?? '公开'
}
function setChoice(itemId: string, revision: Revision, scope: ReleaseScope) {
  scopeChoice[scopeKey(itemId, revision)] = scope
}

function loadRecords() {
  run(() => { records.value = listSourceRecords() }, '已读取现有工作台记录')
}

function save() {
  const record = records.value.find(r => `${r.module}:${r.row}` === source.value)
  if (current.value) {
    if (run(() => { reviseMaterial(selected.value, body.value, record); return true }, '修订已登记')) body.value = ''
  } else {
    const key = run(() => registerMaterial(title.value, kind.value, body.value, record), '材料已登记')
    if (key) { selected.value = key; title.value = ''; body.value = '' }
  }
}

function edit(key: string) {
  selected.value = key
  body.value = ''
  source.value = ''
}

function releaseAs(revision: Revision, scope: ReleaseScope) {
  setChoice(current.value!.id, revision, scope)
  run(() => changeRelease(current.value!.id, revision.number, '已核发', scope),
    scope === '内部' ? `第 ${revision.number} 版已按内部范围核发，不进入公开目录` : `第 ${revision.number} 版已按公开范围核发，进入发布目录`)
}

function releaseWithChoice(revision: Revision) {
  releaseAs(revision, choiceFor(current.value!.id, revision))
}

async function exportReference(revision: Revision) {
  const { downloadJson } = await import('@/handover/download')
  run(() => {
    const doc = releaseReferenceDocument(ledger.value, current.value!.id, revision.number)
    downloadJson('handover-release-reference.json', doc)
    return true
  }, `第 ${revision.number} 版原核发参照已生成`)
}
</script>

<template>
  <section class="page handover-page">
    <header class="page-head">
      <div><h2>交接材料</h2><p class="page-desc">登记版本，并按每个版本选择核发范围：公开版进发布目录，内部版仅供内部值守交接。</p></div>
      <RouterLink class="btn" to="/handover/desk">接班办理</RouterLink>
    </header>
    <label>筛选材料标题 <input v-model="keyword" type="search" data-testid="material-search" /></label>
    <ul class="handover-list">
      <li v-for="item in materials" :key="item.id">
        <button class="btn" type="button" @click="edit(item.id)">{{ item.title }}</button>
        <span>{{ item.kind }} · {{ item.revisions.length }} 版</span>
      </li>
      <li v-if="!materials.length">暂无匹配的交接材料</li>
    </ul>
    <button type="button" class="btn" @click="edit('')">新建材料</button>
    <form class="handover-form" @submit.prevent="save">
      <h3>{{ current ? `修订 ${current.title}` : '登记材料' }}</h3>
      <template v-if="!current">
        <label>材料标题 <input v-model="title" required maxlength="80" data-testid="material-title" /></label>
        <label>材料类别 <select v-model="kind"><option v-for="name in materialKinds" :key="name">{{ name }}</option></select></label>
      </template>
      <label>材料正文 <textarea v-model="body" required rows="5" maxlength="60000" data-testid="material-body" /></label>
      <details @toggle="($event.target as HTMLDetailsElement).open && loadRecords()">
        <summary>关联工作台原记录</summary>
        <label>来源记录 <select v-model="source"><option value="">无关联</option><option v-for="record in records" :key="`${record.module}:${record.row}`" :value="`${record.module}:${record.row}`">{{ record.title }} · {{ record.state }}</option></select></label>
      </details>
      <button type="submit" class="btn primary" data-testid="material-save">{{ current ? '登记修订' : '登记材料' }}</button>
    </form>
    <section v-if="current" aria-label="材料版本">
      <h3>版本与送交</h3>
      <label>接班席 <select v-model="desk" data-testid="dispatch-desk"><option v-for="name in receivingDesks" :key="name">{{ name }}</option></select></label>
      <article v-for="revision in current.revisions" :key="revision.number" class="handover-card" :data-testid="`revision-card-${revision.number}`">
        <h4>
          第 {{ revision.number }} 版 · {{ revision.state }}
          <span v-if="revision.state === '已核发'" class="scope-tag" :class="revision.scope === '内部' ? 'scope-internal' : 'scope-public'" :data-testid="`revision-scope-${revision.number}`">
            {{ revision.scope === '内部' ? '内部范围 · 不进公开目录' : '公开范围 · 发布目录' }}
          </span>
        </h4>
        <p class="handover-body" data-testid="revision-body">{{ revision.body }}</p>
        <p v-if="revision.source">来源 {{ revision.source.title }} · {{ revision.source.state }}</p>
        <div v-if="revision.state === '草稿'" class="release-box" data-testid="release-box">
          <label class="release-scope-label">
            本版核发范围
            <select
              :value="choiceFor(current.id, revision)"
              :data-testid="`release-scope-select-${revision.number}`"
              @change="setChoice(current.id, revision, ($event.target as HTMLSelectElement).value as ReleaseScope)"
            >
              <option value="公开">公开（公开通知，进入发布目录与公开清单）</option>
              <option value="内部">内部（内部值守，仅内部交接，不进入公开目录）</option>
            </select>
          </label>
          <div class="release-actions">
            <button type="button" class="btn primary" :data-testid="`release-submit-${revision.number}`" @click="releaseWithChoice(revision)">核发材料</button>
            <button type="button" class="btn" :data-testid="`release-public-${revision.number}`" @click="releaseAs(revision, '公开')">公开核发第 {{ revision.number }} 版</button>
            <button type="button" class="btn" :data-testid="`release-internal-${revision.number}`" @click="releaseAs(revision, '内部')">内部核发第 {{ revision.number }} 版</button>
          </div>
          <p class="release-hint">同一材料的不同版次可分别选择范围；内部版即使已核发，也不会出现在发布目录或公开清单中。</p>
        </div>
        <template v-if="revision.state === '已核发'">
          <div class="release-actions">
            <button class="btn" type="button" :data-testid="`dispatch-${revision.number}`" @click="run(() => dispatchMaterial(current!.id, revision.number, desk), '已送交接班席')">送交接班席</button>
            <button class="btn" type="button" :data-testid="`export-reference-${revision.number}`" @click="exportReference(revision)">下载原核发参照</button>
            <button class="btn" type="button" @click="run(() => changeRelease(current!.id, revision.number, '已撤回'), '已撤回核发')">撤回核发</button>
          </div>
          <p v-if="revision.scope === '内部'" class="release-hint" :data-testid="`internal-note-${revision.number}`">内部版正文仅随内部交接与内部回执流转。</p>
        </template>
      </article>
    </section>
    <p v-if="notice" role="status" data-testid="material-notice">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text" data-testid="material-error">{{ error }}</p>
  </section>
</template>
