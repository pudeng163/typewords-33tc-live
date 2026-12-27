<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { BaseButton, PopConfirm, Toast } from '@/base'
import SettingItem from '@/components/setting/SettingItem.vue'
import { clearCloudAuthError, cloudState, signInWithWorkBuddy, signOutCloud } from '@/core/cloud'
import { useCloudSync } from '@/core/composables/useCloudSync'
import { useBaseStore, useSettingStore } from '@/core/stores'

const { t } = useI18n()
const store = useBaseStore()
const settingStore = useSettingStore()
const { pushLocal, pullRemote, prepareAfterLogin, syncNow } = useCloudSync()

const loginLoading = ref(false)
const actionLoading = ref<'' | 'prepare' | 'push' | 'pull' | 'sync' | 'logout'>('')
let preparing = false

const displayName = computed(() => cloudState.user?.name || t('cloud_sync_default_user'))

const statusText = computed(() => {
  if (cloudState.status === 'success') return t('cloud_sync_status_success')
  if (cloudState.status === 'error') return t('cloud_sync_status_error', { msg: cloudState.statusMessage || '' })
  if (cloudState.status === 'syncing') return t('cloud_sync_status_syncing')
  return t('cloud_sync_status_idle')
})

async function onLogin() {
  if (loginLoading.value) return
  loginLoading.value = true
  clearCloudAuthError()
  try {
    const res = await signInWithWorkBuddy()
    if (!res.ok) {
      Toast.error(t('cloud_sync_login_failed', { msg: res.error || '' }))
    }
  } finally {
    loginLoading.value = false
  }
}

async function ensurePrepared() {
  if (preparing) return
  if (!cloudState.signedIn || cloudState.readyForUser) return
  if (!store.load || !settingStore.load) return
  preparing = true
  actionLoading.value = 'prepare'
  try {
    await prepareAfterLogin()
  } finally {
    preparing = false
    actionLoading.value = ''
  }
}

function onRetryPrepare() {
  prepareAfterLogin()
}

async function onPush() {
  if (actionLoading.value) return
  actionLoading.value = 'push'
  try {
    const ok = await pushLocal()
    if (ok) Toast.success(t('cloud_sync_sync_success'))
    else Toast.error(t('cloud_sync_push_failed'))
  } finally {
    actionLoading.value = ''
  }
}

async function onPull() {
  if (actionLoading.value) return
  actionLoading.value = 'pull'
  try {
    const ok = await pullRemote()
    if (ok) Toast.success(t('cloud_sync_pull_success'))
    else Toast.error(t('cloud_sync_pull_failed'))
  } finally {
    actionLoading.value = ''
  }
}

async function onSync() {
  if (actionLoading.value) return
  actionLoading.value = 'sync'
  try {
    const ok = await syncNow()
    if (ok) Toast.success(t('cloud_sync_sync_success'))
    else Toast.error(t('cloud_sync_status_error', { msg: cloudState.statusMessage || '' }))
  } finally {
    actionLoading.value = ''
  }
}

async function onLogout() {
  if (actionLoading.value) return
  actionLoading.value = 'logout'
  try {
    await signOutCloud()
    Toast.success(t('cloud_sync_logout_success'))
  } finally {
    actionLoading.value = ''
  }
}

watch(
  () => [cloudState.signedIn, cloudState.user?.id, cloudState.readyForUser, store.load, settingStore.load],
  () => {
    ensurePrepared()
  },
  { immediate: true }
)

onMounted(() => {
  ensurePrepared()
})
</script>

<template>
  <div class="cloud-sync">
    <SettingItem :title="$t('cloud_sync_title')" :desc="$t('cloud_sync_desc')">
      <template v-if="!cloudState.initialized">
        <span class="text-sm text-gray">{{ $t('cloud_sync_checking') }}</span>
      </template>
      <template v-else-if="!cloudState.signedIn">
        <BaseButton size="large" :loading="loginLoading" @click="onLogin">
          {{ $t('cloud_sync_login_btn') }}
        </BaseButton>
      </template>
      <template v-else>
        <span class="text-sm">{{ $t('cloud_sync_signed_in_as', { name: displayName }) }}</span>
        <PopConfirm :title="$t('cloud_sync_logout_confirm')" @confirm="onLogout">
          <BaseButton size="large" type="info" :loading="actionLoading === 'logout'" :disabled="!!actionLoading">
            {{ $t('cloud_sync_logout') }}
          </BaseButton>
        </PopConfirm>
      </template>
    </SettingItem>

    <div v-if="cloudState.authError" class="text-red text-sm mb-2 break-all">
      {{ $t('cloud_sync_login_failed', { msg: cloudState.authError }) }}
    </div>

    <div v-if="cloudState.initialized && !cloudState.signedIn" class="text-sm text-gray mb-3">
      {{ $t('cloud_sync_login_hint') }}
    </div>

    <template v-if="cloudState.signedIn">
      <!-- 登录完成但尚未选择首次同步方向 -->
      <div v-if="!cloudState.readyForUser" class="cloud-sync-panel">
        <template v-if="cloudState.remoteHasData">
          <div class="font-bold mb-1">{{ $t('cloud_sync_remote_choice') }}</div>
          <div class="text-sm text-gray mb-3">
            <div>· {{ $t('cloud_sync_upload_note') }}</div>
            <div>· {{ $t('cloud_sync_download_note') }}</div>
          </div>
          <div class="flex gap-space flex-wrap">
            <BaseButton
              size="large"
              :loading="actionLoading === 'push'"
              :disabled="!!actionLoading && actionLoading !== 'push'"
              @click="onPush"
            >
              {{ $t('cloud_sync_upload_local') }}
            </BaseButton>
            <BaseButton
              size="large"
              type="info"
              :loading="actionLoading === 'pull'"
              :disabled="!!actionLoading && actionLoading !== 'pull'"
              @click="onPull"
            >
              {{ $t('cloud_sync_download_remote') }}
            </BaseButton>
          </div>
        </template>
        <template v-else>
          <div class="text-sm">
            <span v-if="cloudState.status === 'error'" class="text-red break-all">{{ statusText }}</span>
            <span v-else>{{ $t('cloud_sync_uploading_first') }}</span>
          </div>
          <div v-if="cloudState.status === 'error'" class="mt-2">
            <BaseButton
              size="large"
              :loading="actionLoading === 'prepare'"
              :disabled="!!actionLoading"
              @click="onRetryPrepare"
            >
              {{ $t('cloud_sync_retry') }}
            </BaseButton>
          </div>
        </template>
      </div>

      <!-- 已完成同步方向选择：自动同步 + 手动立即同步 -->
      <div v-else class="cloud-sync-panel">
        <div class="text-sm mb-3">
          <span v-if="cloudState.status === 'success'" class="text-green">{{ statusText }}</span>
          <span v-else-if="cloudState.status === 'error'" class="text-red break-all">{{ statusText }}</span>
          <span v-else>{{ statusText }}</span>
        </div>
        <div class="flex gap-space flex-wrap">
          <BaseButton
            size="large"
            :loading="actionLoading === 'sync'"
            :disabled="!!actionLoading && actionLoading !== 'sync'"
            @click="onSync"
          >
            {{ $t('cloud_sync_sync_now') }}
          </BaseButton>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped lang="scss">
.cloud-sync-panel {
  margin: 0 0 1rem;
  padding: 0.75rem 1rem;
  border-radius: 0.5rem;
  background: var(--color-second);
  border: 1px solid var(--color-third);
}
</style>
