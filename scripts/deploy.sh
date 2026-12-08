#!/usr/bin/env bash
# Publica o Rahor Poker no Cloudflare de ponta a ponta.
# Precisa de CLOUDFLARE_API_TOKEN (ou de um proxy que injete o token).
# Uso: bash scripts/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/.."
W="npx wrangler"

echo "▶ Verificando o token do Cloudflare…"
$W whoami >/dev/null

echo "▶ Build e testes"
npm run -s typecheck
npm test --silent
npx vite build

echo "▶ Migrações do D1 (remoto)"
$W d1 migrations apply rahor-poker --remote

secrets=$($W secret list 2>/dev/null || echo "[]")
tem() { grep -q "\"$1\"" <<<"$secrets"; }
gerar() { node -e 'console.log(require("crypto").randomBytes(36).toString("base64url"))'; }

if ! tem SESSION_SECRET; then echo "▶ Criando SESSION_SECRET"; gerar | $W secret put SESSION_SECRET >/dev/null; fi
if ! tem CPF_PEPPER; then echo "▶ Criando CPF_PEPPER"; gerar | $W secret put CPF_PEPPER >/dev/null; fi
if ! tem MASTER_PASSWORD && ! tem ACCESS_AUD; then
  SENHA=$(node -e 'console.log(require("crypto").randomBytes(12).toString("base64url"))')
  echo "$SENHA" | $W secret put MASTER_PASSWORD >/dev/null
  echo "★ Senha de contingência do Master (troque pelo Access): $SENHA"
fi
if [ -n "${ACCESS_AUD:-}" ]; then echo "$ACCESS_AUD" | $W secret put ACCESS_AUD >/dev/null; fi
if [ -n "${MASTER_EMAILS:-}" ]; then echo "$MASTER_EMAILS" | $W secret put MASTER_EMAILS >/dev/null; fi

echo "▶ Publicando (poker.rahorgroup.com)"
$W deploy

echo "▶ Teste rápido"
for i in $(seq 1 30); do
  if curl -fsS https://poker.rahorgroup.com/api/avatars >/dev/null 2>&1; then echo "✅ No ar: https://poker.rahorgroup.com"; exit 0; fi
  sleep 5
done
echo "⚠️ Publicado, mas o domínio ainda não respondeu (o certificado pode levar alguns minutos)."
