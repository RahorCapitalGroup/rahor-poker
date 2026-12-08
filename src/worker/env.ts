export interface Env {
  DB: D1Database;
  TABLES: DurableObjectNamespace;
  ASSETS: Fetcher;
  /** Segredo para assinar sessões (wrangler secret put SESSION_SECRET). */
  SESSION_SECRET: string;
  /** Cloudflare Access: domínio da equipe, ex. "rahor.cloudflareaccess.com". */
  ACCESS_TEAM_DOMAIN?: string;
  /** Cloudflare Access: Application Audience (AUD) tag. */
  ACCESS_AUD?: string;
  /** E-mails autorizados como Master Supreme (separados por vírgula). */
  MASTER_EMAILS?: string;
  /** Senha de contingência do painel enquanto o Access não estiver configurado. */
  MASTER_PASSWORD?: string;
  /** Só em desenvolvimento local (.dev.vars). Nunca em produção. */
  DEV_MODE?: string;
}
