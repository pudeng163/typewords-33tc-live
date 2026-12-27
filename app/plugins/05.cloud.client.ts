import { initCloud } from '@/core/cloud'

export default defineNuxtPlugin(async () => {
  // 应用启动即恢复 WorkBuddy 云服务会话，并处理 OAuth 登录回调（早于页面/路由守卫）
  await initCloud()
})
