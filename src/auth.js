// Vérifie le JWT posé par Cloudflare Access (header Cf-Access-Jwt-Assertion).
// Le port n'est publié que sur 127.0.0.1 et seul cloudflared y accède, mais on
// re-vérifie quand même : si quelqu'un contourne Access (règle mal configurée,
// autre hostname pointant ici), il n'a rien.
import { createRemoteJWKSet, jwtVerify } from 'jose';
const env = {
  authDisabled: process.env.AUTH_DISABLED === '1',
  cfTeamDomain: process.env.CF_ACCESS_TEAM_DOMAIN || '',
  cfAud: process.env.CF_ACCESS_AUD || '',
  allowedEmails: (process.env.ALLOWED_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
};

let jwks;

export function assertAuthConfigured() {
  if (env.authDisabled) {
    console.warn('[auth] AUTH_DISABLED=1 : à utiliser uniquement en local');
    return;
  }
  if (!env.cfTeamDomain || !env.cfAud) {
    throw new Error('CF_ACCESS_TEAM_DOMAIN et CF_ACCESS_AUD sont requis (ou AUTH_DISABLED=1 en dev)');
  }
  jwks = createRemoteJWKSet(new URL(`https://${env.cfTeamDomain}/cdn-cgi/access/certs`));
}

export async function authHook(req, reply) {
  if (env.authDisabled) return;
  if (req.url === '/healthz') return;
  const token = req.headers['cf-access-jwt-assertion'];
  if (!token) return reply.code(401).send('Unauthorized');
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: `https://${env.cfTeamDomain}`,
      audience: env.cfAud,
    });
    const email = String(payload.email || '').toLowerCase();
    if (env.allowedEmails.length && !env.allowedEmails.includes(email)) {
      return reply.code(403).send('Forbidden');
    }
    req.user = email;
  } catch {
    return reply.code(401).send('Unauthorized');
  }
}
