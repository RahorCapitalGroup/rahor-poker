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
  /** Alternativa: SHA-256 (hex) da senha do Master, gravado em app_config na instalação. */
  MASTER_PASSWORD_SHA256?: string;
  /** Passaporte Rahor: chave PÚBLICA (JWK, ECDSA P-256) que valida os bilhetes do poker. */
  PASSAPORTE_CHAVE_PUBLICA?: string;
  /** Passaporte Rahor: segredo do bilhete HMAC (HMAC-SHA256 da chave de serviço com "poker-ticket", em hex). */
  PASSAPORTE_TICKET_SEGREDO?: string;
  /** Origem do Passaporte (padrão https://rahorgroup.com). */
  PASSAPORTE_ORIGEM?: string;
  /** Segredo para o HMAC do CPF (impede contas repetidas sem guardar o CPF). */
  CPF_PEPPER?: string;
  /** Consulta oficial de CPF (SERPRO). Sem isso, a maioridade é conferida pelo Master. */
  SERPRO_CONSUMER_KEY?: string;
  SERPRO_CONSUMER_SECRET?: string;
  SERPRO_BASE_URL?: string;
  /** Só em desenvolvimento local (.dev.vars). Nunca em produção. */
  DEV_MODE?: string;
}
