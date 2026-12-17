// Platform values are read at use time. See the Webdev service/authentication skills.
export const ENV = {
  get appId() { return process.env.MANUS_PROJECT_ID ?? ""; },
  get cookieSecret() { return process.env.MANUS_JWT_SECRET ?? ""; },
  get databaseUrl() { return process.env.DATABASE_URL ?? ""; },
  get oAuthServerUrl() { return process.env.MANUS_OAUTH_API_URL ?? ""; },
  // Preserve the legacy hint when supplied; otherwise roles remain application data.
  get ownerOpenId() { return process.env.OWNER_OPEN_ID ?? ""; },
  get initialAdminEmail() { return process.env.INITIAL_ADMIN_EMAIL ?? ""; },
  get supabaseUrl() { return process.env.SUPABASE_URL ?? "https://voktoxsxbyzhfmthmuzn.supabase.co"; },
  get supabasePublishableKey() { return process.env.SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_Y38R3cWY9x5vunVJ1us4jQ_QO4uXMoW"; },
  // Server-only database access key. Never expose this value to browser code.
  get supabaseSecretKey() { return process.env.SUPABASE_SECRET_KEY ?? ""; },
  get supabaseServiceRoleKey() { return process.env.SUPABASE_SERVICE_ROLE_KEY ?? ""; },
  get pushVapidPublicKey() { return process.env.VAPID_PUBLIC_KEY ?? ""; },
  get pushVapidPrivateKey() { return process.env.VAPID_PRIVATE_KEY ?? ""; },
  get pushVapidSubject() { return process.env.VAPID_SUBJECT ?? "mailto:admin@trendingporn.top"; },
  get isProduction() { return process.env.NODE_ENV === "production"; },
  get paystackSecretKey() { return process.env.PAYSTACK_SECRET_KEY ?? ""; },
  get paystackPublicKey() { return process.env.PAYSTACK_PUBLIC_KEY ?? ""; },
  get paystackWebhookSecret() { return process.env.PAYSTACK_WEBHOOK_SECRET ?? ""; },
  get datingPaymentUrl() { return process.env.DATING_PAYMENT_URL ?? "https://paystack.shop/pay/4p07am-01y"; },
  get paystackDatingPlanCode() { return (process.env.PAYSTACK_DATING_PLAN_CODE ?? process.env.PAYSTACK_PLAN_CODE ?? "").trim(); },
  get forgeApiUrl() { return process.env.MANUS_API_URL ?? ""; },
  get forgeApiKey() { return process.env.MANUS_API_KEY ?? ""; },
};
