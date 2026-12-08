// Gera o par de chaves ECDSA P-256 do bilhete do poker.
// A PRIVADA vai só para o core-web (rahorgroup.com); a PÚBLICA vai para o rahor-poker.
// Uso: node scripts/gerar-chave-passaporte.mjs
const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const priv = JSON.stringify(await crypto.subtle.exportKey("jwk", kp.privateKey));
const pub = JSON.stringify(await crypto.subtle.exportKey("jwk", kp.publicKey));
console.log("# No core-web (NUNCA no poker):");
console.log(`echo '${priv}' | npx wrangler secret put POKER_BILHETE_CHAVE_PRIVADA --name core-web\n`);
console.log("# No rahor-poker:");
console.log(`echo '${pub}' | npx wrangler secret put PASSAPORTE_CHAVE_PUBLICA`);
