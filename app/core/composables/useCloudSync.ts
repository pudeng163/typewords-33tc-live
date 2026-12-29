import { useExport } from '../hooks/export'
import { useBaseStore, useSettingStore } from '../stores'
import { cloudState, getCloudDb, getCloudSyncDb, markCloudSyncReady, setCloudStatus } from '../cloud'
import { SyncDataType } from '../types'
import { useDataSyncPersistence } from './useDataSyncPersistence'

/**
 * WorkBuddy 云服务同步动作封装（基于现有 useDataSyncPersistence 的存储语义）：
 * - 登录后云端为空：自动上传本机数据，之后本地改动会自动双向同步
 * - 云端已有数据：由用户在设置页显式选择「上传本地」或「下载云端」，避免误覆盖
 * - 已选定方向后，可在设置页手动「立即同步」，按时间戳/版本号双向合并
 */
export function useCloudSync() {
  const store = useBaseStore()
  const settingStore = useSettingStore()
  const dataSync = useDataSyncPersistence()
  const { getExportedData } = useExport()

  async function pushLocal(db = getCloudDb()): Promise<boolean> {
    if (!db) return false
    setCloudStatus('syncing')
    try {
      const exported = await getExportedData()
      const ok = await dataSync.forcePushLocalDataToRemote(exported.val, db)
      if (!ok) {
        if (cloudState.status !== 'error') setCloudStatus('error', '上传失败，请重试')
        return false
      }
      markCloudSyncReady()
      setCloudStatus('success')
      return true
    } catch (e) {
      setCloudStatus('error', (e as Error)?.message ?? String(e))
      return false
    }
  }

  async function pullRemote(db = getCloudDb()): Promise<boolean> {
    if (!db) return false
    setCloudStatus('syncing')
    try {
      const ok = await dataSync.pullAllRemoteToLocal(db)
      if (!ok) {
        if (cloudState.status !== 'error') setCloudStatus('error', '下载失败，请重试')
        return false
      }
      markCloudSyncReady()
      setCloudStatus('success')
      return true
    } catch (e) {
      setCloudStatus('error', (e as Error)?.message ?? String(e))
      return false
    }
  }

  /** 登录完成且尚未选择同步方向时调用：云端为空则自动上传，否则等待用户选择方向 */
  async function prepareAfterLogin(): Promise<void> {
    if (!cloudState.signedIn || cloudState.readyForUser) return
    const db = getCloudDb()
    if (!db) return
    setCloudStatus('syncing')
    try {
      const { data, error } = await db.from('typewords_data').select('type, data_version')
      if (error) {
        setCloudStatus('error', error.message ?? String(error))
        return
      }
      const rows = Array.isArray(data) ? (data as Array<{ type?: string; data_version?: number | null }>) : []
      const hasRemote = rows.some(row => row?.data_version !== null && row?.data_version !== undefined)
      cloudState.remoteHasData = hasRemote
      if (!hasRemote) {
        await pushLocal(db)
      } else {
        setCloudStatus('idle')
      }
    } catch (e) {
      setCloudStatus('error', (e as Error)?.message ?? String(e))
    }
  }

  /**
   * 每日背完单词后自动调用：只要已登录 WorkBuddy，就把当前学习进度同步到云端。
   * 未登录时静默跳过；同步成功后会标记该账号已完成首次同步，后续改动继续自动双向同步。
   */
  async function syncAfterDailyStudy(): Promise<boolean> {
    if (!cloudState.signedIn) return false
    const db = getCloudDb()
    if (!db) return false
    return await pushLocal(db)
  }

  /** 手动立即同步：按时间戳/版本号比较，本地新则上传、云端新则拉取 */
  async function syncNow(): Promise<boolean> {
    const db = getCloudSyncDb() ?? getCloudDb()
    if (!db) return false
    setCloudStatus('syncing')
    try {
      await dataSync.saveDictState(store.$state, { client: db })
      await dataSync.saveLocalAndSync(SyncDataType.setting, settingStore.$state, { client: db })
      const wordCompact = await dataSync.getLocalCompactDataByType(SyncDataType.practice_word)
      if (wordCompact) {
        await dataSync.saveLocalAndSync(SyncDataType.practice_word, wordCompact, { client: db })
      }
      const articleCompact = await dataSync.getLocalCompactDataByType(SyncDataType.practice_article)
      if (articleCompact) {
        await dataSync.saveLocalAndSync(SyncDataType.practice_article, articleCompact, { client: db })
      }
    } catch (e) {
      setCloudStatus('error', (e as Error)?.message ?? String(e))
      return false
    }
    if (cloudState.status !== 'error') {
      setCloudStatus('success')
      return true
    }
    return false
  }

  return { pushLocal, pullRemote, prepareAfterLogin, syncNow, syncAfterDailyStudy }
}
