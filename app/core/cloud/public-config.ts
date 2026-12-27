/**
 * WorkBuddy 云服务 publicConfig（由 workbuddy_cloud_service activate 下发的公开配置）。
 *
 * 这些值可以随前端产物发布：publishableKey 只标识应用，安全性由服务端 Origin 精确匹配保证。
 * 请勿在此文件中加入任何私密凭据（envId / provider key / service role key 均只在服务端）。
 */
export const publicConfig = {
  endpoint: 'https://typewords-66081.app.workbuddy.host',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
  publishableKey: 'wbpk_EGAdcWLjPs60GjMU8XTbon_KqGXLRBDPiEkB7xlBQvO6BLsstTKhYiq',
} as const
