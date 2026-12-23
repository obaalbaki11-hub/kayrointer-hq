/* Email sign-in for Kayro Build. Browser owner and wallet tokens remain valid for legacy users. */
import { token, rid, sha256, body, json, fail } from './util.js';
import { cleanFp, ipHash, checkPass } from './limits.js';
import { sendEmail } from './pay.js';

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;
const LOGIN_MS = 15 * 60 * 1000;
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const WINDOW_MS = 15 * 60 * 1000;
const validToken = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{32,100}$/.test(value);

// __Host- prevents other subdomains from setting or overriding production sessions. Local HTTP
// cannot set Secure cookies, so use a separate host-only name on loopback for development only.
function cookieSettings(request) {
  const url = new URL(request.url);
  if (url.protocol === 'https:') return { name: '__Host-kb_session', secure: '; Secure' };
  if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return { name: 'kb_session_local', secure: '' };
  return null;
}
function sessionToken(request) {
  const settings = cookieSettings(request);
  if (!settings) return '';
  const values = (request.headers.get('cookie') || '').split(';').map(x => x.trim()).filter(x => x.startsWith(`${settings.name}=`));
  if (values.length !== 1) return '';
  return values[0].slice(settings.name.length + 1);
}
function sessionCookie(request, value, maxAge) {
  const settings = cookieSettings(request);
  return settings ? `${settings.name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${settings.secure}` : null;
}
export function rejectCrossOriginCookieWrite(request) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method) || !sessionToken(request)) return false;
  return request.headers.get('origin') !== new URL(request.url).origin;
}

// Atomic windowed limits prevent parallel requests bypassing throttles. Keys are hashed to avoid storing IPs.
async function reserve(env, key, limit, now) {
  const row = await env.DB.prepare(`INSERT INTO kb_auth_limits (key, window_start, count) VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET
      count = CASE WHEN window_start <= ? THEN 1 ELSE count + 1 END,
      window_start = CASE WHEN window_start <= ? THEN excluded.window_start ELSE window_start END
    WHERE window_start <= ? OR count < ? RETURNING count`)
    .bind(key, now, now - WINDOW_MS, now - WINDOW_MS, now - WINDOW_MS, limit).first();
  return !!row;
}

export async function accountFrom(env, request) {
  const value = sessionToken(request);
  if (!validToken(value)) return null;
  return env.DB.prepare(`SELECT a.id, a.email FROM kb_sessions s JOIN kb_accounts a ON a.id = s.account_id
    WHERE s.token_hash = ? AND s.expires_at > ?`).bind(await sha256(value), Date.now()).first();
}

export async function accountOwnsProject(env, request, projectId) {
  const account = await accountFrom(env, request);
  if (!account) return false;
  return !!(await env.DB.prepare('SELECT 1 AS ok FROM kb_account_projects WHERE project_id = ? AND account_id = ?')
    .bind(projectId, account.id).first());
}

export async function accountWallet(env, request) {
  const account = await accountFrom(env, request);
  if (!account) return null;
  return env.DB.prepare(`SELECT w.* FROM kb_account_wallets a JOIN wallets w ON w.id = a.wallet_id WHERE a.account_id = ?`)
    .bind(account.id).first();
}

export async function accountRequest(request, env, origin) {
  const b = await body(request, 4000);
  const email = String(b.email || '').trim().toLowerCase();
  if (!EMAIL.test(email)) return fail(400, 'email', 'Please enter a valid email address.');
  const fp = cleanFp(b.fp);
  const ip = await ipHash(env, request);
  if (!fp || !(await checkPass(env, request.headers.get('x-kb-pass'), fp, ip)))
    return fail(401, 'pass', 'Please confirm you are human first.');
  // The generic mailer logs unsent message bodies. Never call it for login without a configured key.
  if (!env.RESEND_KEY) return fail(503, 'email_unavailable', 'Email sign-in is temporarily unavailable.');
  const now = Date.now();
  const ipKey = `ip:${ip}`;
  const emailKey = `email:${await sha256(email)}`;
  if (!(await reserve(env, ipKey, 12, now)) || !(await reserve(env, emailKey, 3, now)))
    return fail(429, 'rate_limit', 'Too many sign-in requests. Please try again later.');
  const secret = token(32);
  const hash = await sha256(secret);
  await env.DB.prepare('INSERT INTO kb_login_challenges (token_hash, email, expires_at) VALUES (?, ?, ?)')
    .bind(hash, email, now + LOGIN_MS).run();
  const link = `${origin}/build/auth-callback.html#kb-login=${encodeURIComponent(secret)}`;
  const result = await sendEmail(env, { to: email, subject: 'Sign in to Kayro Build',
    text: `Use this link to sign in to Kayro Build. It expires in 15 minutes and can only be used once.\n\n${link}\n\nIf you did not request this, you can ignore this email.` });
  if (!result.ok) {
    await env.DB.prepare('DELETE FROM kb_login_challenges WHERE token_hash = ?').bind(hash).run();
    return fail(503, 'email_unavailable', 'Email sign-in is temporarily unavailable.');
  }
  return json({ sent: true });
}

export async function accountVerify(request, env) {
  const b = await body(request, 4000);
  if (!validToken(b.token)) return fail(400, 'invalid_link', 'This sign-in link is invalid or expired.');
  if (!cookieSettings(request)) return fail(400, 'secure_context', 'Sign-in requires a secure connection.');
  const now = Date.now();
  const challenge = await env.DB.prepare(`UPDATE kb_login_challenges SET used_at = ? WHERE token_hash = ?
    AND used_at IS NULL AND expires_at > ? RETURNING email`).bind(now, await sha256(b.token), now).first();
  if (!challenge) return fail(400, 'invalid_link', 'This sign-in link is invalid or expired.');
  const id = rid(16);
  await env.DB.prepare('INSERT OR IGNORE INTO kb_accounts (id, email, created_at) VALUES (?, ?, ?)')
    .bind(id, challenge.email, now).run();
  const account = await env.DB.prepare('SELECT id, email FROM kb_accounts WHERE email = ?').bind(challenge.email).first();
  const session = token(32);
  await env.DB.prepare('INSERT INTO kb_sessions (token_hash, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256(session), account.id, now + SESSION_MS, now).run();
  return json({ account: { email: account.email } }, 200, { 'set-cookie': sessionCookie(request, session, Math.floor(SESSION_MS / 1000)) });
}

export async function accountInfo(request, env) {
  const account = await accountFrom(env, request);
  return account ? json({ account: { email: account.email } }) : fail(401, 'account', 'Please sign in.');
}

export async function accountLogout(request, env) {
  const value = sessionToken(request);
  if (validToken(value)) await env.DB.prepare('DELETE FROM kb_sessions WHERE token_hash = ?').bind(await sha256(value)).run();
  const cookie = sessionCookie(request, '', 0);
  return json({ signed_out: true }, 200, cookie ? { 'set-cookie': cookie } : {});
}

export async function accountProjects(request, env) {
  const account = await accountFrom(env, request);
  if (!account) return fail(401, 'account', 'Please sign in.');
  const rows = await env.DB.prepare(`SELECT p.id, p.title, p.head_n, p.updated_at FROM kb_account_projects a
    JOIN projects p ON p.id = a.project_id WHERE a.account_id = ? ORDER BY p.updated_at DESC LIMIT 100`)
    .bind(account.id).all();
  return json({ projects: rows.results });
}

/** Bind existing credentials to the signed-in account. Never transfer an already linked project or wallet. */
export async function accountClaim(request, env) {
  const account = await accountFrom(env, request);
  if (!account) return fail(401, 'account', 'Please sign in.');
  const b = await body(request, 4000);
  if (b.expected_account && b.expected_account !== account.email)
    return fail(409, 'account_changed', 'Your account changed. Please try again.');
  const project = String(b.project || '');
  const walletToken = request.headers.get('x-kb-wallet') || '';
  let wallet = null;
  if (project) {
    if (!/^[a-z0-9]{6,16}$/.test(project)) return fail(404, 'not_found', 'No such project.');
    const p = await env.DB.prepare('SELECT owner_hash FROM projects WHERE id = ?').bind(project).first();
    const owner = request.headers.get('x-kb-owner') || '';
    if (!p || !validToken(owner) || await sha256(owner) !== p.owner_hash)
      return fail(403, 'forbidden', 'This browser cannot claim that project.');
    const linked = await env.DB.prepare('SELECT account_id FROM kb_account_projects WHERE project_id = ?').bind(project).first();
    if (linked && linked.account_id !== account.id) return fail(409, 'already_linked', 'This project is already linked to another account.');
  }
  if (validToken(walletToken)) {
    wallet = await env.DB.prepare('SELECT id FROM wallets WHERE token_hash = ?').bind(await sha256(walletToken)).first();
    if (!wallet) return fail(403, 'forbidden', 'This browser cannot claim that wallet.');
    const linked = await env.DB.prepare('SELECT account_id, wallet_id FROM kb_account_wallets WHERE account_id = ? OR wallet_id = ?')
      .bind(account.id, wallet.id).first();
    if (linked && (linked.account_id !== account.id || linked.wallet_id !== wallet.id))
      return fail(409, 'wallet_linked', 'This wallet or account is already linked to a different wallet.');
  }
  const stmts = [];
  if (project) stmts.push(env.DB.prepare('INSERT OR IGNORE INTO kb_account_projects (project_id, account_id, created_at) VALUES (?, ?, ?)').bind(project, account.id, Date.now()));
  if (wallet) stmts.push(env.DB.prepare('INSERT OR IGNORE INTO kb_account_wallets (wallet_id, account_id, created_at) VALUES (?, ?, ?)').bind(wallet.id, account.id, Date.now()));
  if (stmts.length) await env.DB.batch(stmts);
  // Check after INSERT OR IGNORE too: another claimant may have won a concurrent race.
  if (project && !(await env.DB.prepare('SELECT 1 AS ok FROM kb_account_projects WHERE project_id = ? AND account_id = ?').bind(project, account.id).first()))
    return fail(409, 'already_linked', 'This project is already linked to another account.');
  if (wallet && !(await env.DB.prepare('SELECT 1 AS ok FROM kb_account_wallets WHERE wallet_id = ? AND account_id = ?').bind(wallet.id, account.id).first()))
    return fail(409, 'wallet_linked', 'This wallet or account is already linked to a different wallet.');
  return json({ claimed: !!project, wallet_claimed: !!wallet, account: { email: account.email } });
}
