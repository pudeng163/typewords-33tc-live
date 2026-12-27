import { reactive } from 'vue'
import { publicConfig } from './public-config'

export type CloudSyncStatus = 'idle' | 'syncing' | 'success' | 'error'

export interface CloudUserInfo {
  id: string
  name?: string
  avatarUrl?: string
}

type CloudModule = typeof import('@tencent-ai/workbuddy-cloud-sdk')
type CloudClient = import('@tencent-ai/workbuddy-cloud-sdk').WorkBuddyCloudClient
type CloudSession = import('@tencent-ai/workbuddy-cloud-sdk').CloudSession

const AUTH_ERROR_KEY = 'typewords_cloud_auth_error'
const SHARECODE_KEY = 'typewords_cloud_sharecode'
const READY_PREFIX = 'typewords_cloud_sync_ready:'

/** 云服务登录与同步状态（客户端单例） */
export const cloudState = reactive({
  /** 是否已经完成一次登录态初始化（插件启动时完成） */
  initialized: false,
  signedIn: false,
  user: null as CloudUserInfo | null,
  /** 同步状态：idle / syncing / success / error */
  status: 'idle' as CloudSyncStatus,
  statusMessage: '',
  /** 登录 / 回调错误文案 */
  authError: '',
  /** 当前账号是否已经完成过首次同步方向选择 */
  readyForUser: false,
  /** 云端是否已有同步数据（未选择同步方向时用于展示提示） */
  remoteHasData: false,
})

let cloudClient: CloudClient | null = null
let cloudDatabase: import('@tencent-ai/workbuddy-cloud-sdk').WorkBuddyDatabaseModule | null = null
let initPromise: Promise<void> | null = null
let authUnsub: (() => void) | null = null

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined'
}

function readReadyFlag(uid: string | undefined): boolean {
  if (!uid || !isBrowser()) return false
  try {
    return localStorage.getItem(READY_PREFIX + uid) === '1'
  } catch {
    return false
  }
}

function writeReadyFlag(uid: string | undefined): void {
  if (!uid || !isBrowser()) return
  try {
    localStorage.setItem(READY_PREFIX + uid, '1')
  } catch {
    // 本地存储不可用时仅本次会话生效
  }
}

function saveShareCodeFromUrl(): void {
  try {
    const url = new URL(window.location.href)
    const share = url.searchParams.get('sharecode')
    if (share) sessionStorage.setItem(SHARECODE_KEY, share)
  } catch {
    // ignore
  }
}

function getStoredShareCode(): string | null {
  try {
    return sessionStorage.getItem(SHARECODE_KEY)
  } catch {
    return null
  }
}

function saveAuthError(message: string): void {
  cloudState.authError = message
  try {
    sessionStorage.setItem(AUTH_ERROR_KEY, message)
  } catch {
    // ignore
  }
}

function consumeAuthError(): string {
  try {
    const msg = sessionStorage.getItem(AUTH_ERROR_KEY) ?? ''
    if (msg) sessionStorage.removeItem(AUTH_ERROR_KEY)
    return msg
  } catch {
    return ''
  }
}

function clearCallbackParams(): void {
  try {
    const url = new URL(window.location.href)
    for (const key of ['code', 'state', 'provider', 'error', 'error_description']) {
      url.searchParams.delete(key)
    }
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  } catch {
    // ignore
  }
}

function buildSettingUrl(): string {
  const url = new URL('/setting', window.location.origin)
  url.searchParams.set('index', '6')
  const share = getStoredShareCode()
  if (share) url.searchParams.set('sharecode', share)
  return url.toString()
}

async function ensureClient(): Promise<CloudClient | null> {
  if (cloudClient) return cloudClient
  if (!isBrowser()) return null
  const mod: CloudModule = await import('@tencent-ai/workbuddy-cloud-sdk')
  cloudClient = mod.createWorkBuddyCloud({
    endpoint: publicConfig.endpoint,
    oauthRelayBaseUrl: publicConfig.oauthRelayBaseUrl,
    publishableKey: publicConfig.publishableKey,
  })
  cloudDatabase = cloudClient.database
  return cloudClient
}

function applySession(session: CloudSession | null): void {
  const user = session?.user
  cloudState.signedIn = !!user
  cloudState.user = user ? { id: user.id, name: user.name, avatarUrl: user.avatarUrl } : null
  cloudState.readyForUser = readReadyFlag(user?.id)
  if (!user) {
    cloudState.status = 'idle'
    cloudState.statusMessage = ''
    cloudState.remoteHasData = false
  }
}

/**
 * 初始化云服务客户端与登录态：处理 WorkBuddy OAuth 回调、恢复会话、订阅登录态变化。
 * 由客户端插件在应用启动时调用（幂等）。
 */
export function initCloud(): Promise<void> {
  if (!isBrowser()) return Promise.resolve()
  if (initPromise) return initPromise

  initPromise = (async () => {
    let client: CloudClient | null = null
    try {
      client = await ensureClient()
    } catch (e) {
      cloudState.initialized = true
      cloudState.authError = (e as Error)?.message ?? '云服务初始化失败'
      return
    }
    if (!client) {
      cloudState.initialized = true
      return
    }

    saveShareCodeFromUrl()

    // 1. 处理 WorkBuddy OAuth 回调（必须在任何路由/初始化逻辑之前）
    const url = new URL(window.location.href)
    const hasOAuthResult = url.searchParams.has('code') || url.searchParams.has('error')
    if (hasOAuthResult) {
      const provider = url.searchParams.get('provider')
      if (provider === 'workbuddy') {
        try {
          const { data: session, error } = await client.auth.handleWorkBuddyCallback()
          if (error) {
            saveAuthError(error.message || '登录失败，请重试')
          } else if (session) {
            clearCallbackParams()
            applySession(session)
            window.location.replace(buildSettingUrl())
            return
          }
        } catch (e) {
          saveAuthError((e as Error)?.message ?? '登录失败，请重试')
        }
      } else {
        saveAuthError('不支持的登录回调方式，请重新登录')
      }
      clearCallbackParams()
      window.location.replace(buildSettingUrl())
      return
    }

    // 2. 订阅登录态变化（SDK 会立即回放一次 INITIAL_SESSION）
    if (!authUnsub) {
      authUnsub = client.auth.onAuthStateChange((event, session) => {
        if (session) {
          applySession(session)
        } else if (event === 'SIGNED_OUT' || event === 'INITIAL_SESSION') {
          applySession(null)
        }
      })
    }

    // 3. 恢复当前会话（必要时 SDK 会自动续期）
    try {
      const { data: session, error } = await client.auth.getSession()
      if (error) {
        // 读取会话失败时不清空本地已有状态之外的内容，仅记录错误供界面提示
        if (!cloudState.authError) cloudState.authError = error.message ?? '读取登录状态失败'
      } else {
        applySession(session)
      }
    } catch (e) {
      if (!cloudState.authError) cloudState.authError = (e as Error)?.message ?? '读取登录状态失败'
    }

    const pendingError = consumeAuthError()
    if (pendingError) cloudState.authError = pendingError
    cloudState.initialized = true
  })()

  return initPromise
}

/**
 * 发起 WorkBuddy 账号登录（OAuth Relay）。
 * 必须在用户点击事件中调用，且在同一标签页跳转。
 */
export async function signInWithWorkBuddy(): Promise<{ ok: boolean; error?: string }> {
  cloudState.authError = ''
  const client = await ensureClient()
  if (!client) {
    const msg = '当前环境无法使用云服务登录'
    cloudState.authError = msg
    return { ok: false, error: msg }
  }
  const back = new URL(window.location.href)
  back.pathname = '/'
  for (const key of ['code', 'state', 'provider', 'error', 'error_description', 'index']) {
    back.searchParams.delete(key)
  }
  if (!back.searchParams.has('sharecode')) {
    const share = getStoredShareCode()
    if (share) back.searchParams.set('sharecode', share)
  }
  try {
    const { data, error } = await client.auth.signInWithOAuth({
      provider: 'workbuddy',
      redirectTo: back.toString(),
    })
    if (error || !data?.url) {
      const msg = error?.message || '登录失败，请稍后重试'
      cloudState.authError = msg
      return { ok: false, error: msg }
    }
    window.location.assign(data.url)
    return { ok: true }
  } catch (e) {
    const msg = (e as Error)?.message ?? '登录失败，请稍后重试'
    cloudState.authError = msg
    return { ok: false, error: msg }
  }
}

/** 是否已登录云服务（WorkBuddy 账号） */
export function isCloudSignedIn(): boolean {
  return cloudState.signedIn
}

/** 已登录时可用的云数据库客户端（忽略是否已完成首次同步方向选择；用于显式上传/下载） */
export function getCloudDb(): import('@tencent-ai/workbuddy-cloud-sdk').WorkBuddyDatabaseModule | null {
  if (!cloudState.signedIn || !cloudDatabase) return null
  return cloudDatabase
}

/** 自动同步可用的云数据库客户端：必须已登录且已完成首次同步方向选择 */
export function getCloudSyncDb(): import('@tencent-ai/workbuddy-cloud-sdk').WorkBuddyDatabaseModule | null {
  if (!cloudState.signedIn || !cloudState.readyForUser || !cloudDatabase) return null
  return cloudDatabase
}

/** 判断一个数据库客户端是否为本应用的云服务客户端 */
export function isCloudDatabase(db: unknown): boolean {
  return !!db && db === cloudDatabase
}

/** 标记当前账号已完成首次同步方向选择，此后所有本地改动自动同步到云端 */
export function markCloudSyncReady(): void {
  if (cloudState.user?.id) writeReadyFlag(cloudState.user.id)
  cloudState.readyForUser = true
}

/** 当前登录用户的昵称（写入 owner_name 展示快照），没有则为 null */
export function getCloudUserName(): string | null {
  return cloudState.user?.name ?? null
}

export function setCloudStatus(status: CloudSyncStatus, message = ''): void {
  cloudState.status = status
  cloudState.statusMessage = status === 'error' ? message : ''
}

export function clearCloudAuthError(): void {
  cloudState.authError = ''
}

/** 退出登录（仅清除本机会话，不删除云端数据与本地学习数据） */
export async function signOutCloud(): Promise<void> {
  const client = await ensureClient()
  if (client) {
    try {
      await client.auth.signOut()
    } catch {
      // 断网也允许登出：本地会话以 applySession(null) 为准
    }
  }
  applySession(null)
  cloudState.authError = ''
}
