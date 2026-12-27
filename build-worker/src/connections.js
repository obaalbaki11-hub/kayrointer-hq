/* Project-scoped, read-only GitHub connector. Only owner-authenticated routes call
 * connectionRoute; no generated page, preview, script, or model receives tokens.
 * Provider content is untrusted source material, never executable instructions. */
import { body, json, fail, rid } from './util.js';

const SCOPE = 'github.issues.read';
const API = 'https://api.github.com';
const MAX_BYTES = 256_000;
const TIMEOUT = 8000;
const enc = new TextEncoder();
const messageFor = {
  invalid_repository: 'Use a GitHub repository in owner/repository form.',
  invalid_request_id: 'Use an action request id of 8 to 120 letters, numbers, underscores or dashes.',
  invalid_token: 'Supply a valid GitHub token or leave it blank for public access.',
  connection_secret: 'Private GitHub connections require the server CONNECTION_SECRET setting.',
  credential_unavailable: 'The stored credential cannot be opened. Reconnect this repository.',
  github_denied: 'GitHub denied access. Check the repository and token permissions.',
  github_missing: 'GitHub could not find this repository or the token cannot access it.',
  github_rate_limited: 'GitHub rate limited this connection. Try again later.',
  github_unavailable: 'GitHub is unavailable. Try again later.',
  github_redirect: 'GitHub redirected this repository. Connect its current owner/repository name.',
  github_timeout: 'GitHub did not respond within the time limit.',
  github_invalid: 'GitHub returned an unexpected or oversized response.',
  connection_revoked: 'This connection has been revoked. Create a new connection to restore access.',
  connection_missing: 'Connection not found.',
};
function problem(code, status = 502) {
  return Object.assign(new Error(messageFor[code] || 'Connection operation failed.'), { code, status });
}
function repositoryName(value) {
  if (typeof value !== 'string' || value.length > 140) throw problem('invalid_repository', 400);
  const pair = value.trim().split('/');
  if (pair.length !== 2 || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(pair[0]) ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(pair[1])) throw problem('invalid_repository', 400);
  return pair.join('/');
}
const clip = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';
const publicConnection = row => ({
  id: row.id, project_id: row.project_id, provider: row.provider, repository: row.repository,
  scope: row.scope, credential_kind: row.credential_kind, status: row.status,
  checked_at: row.checked_at, last_error: row.last_error, created_at: row.created_at,
  revoked_at: row.revoked_at,
});
async function getConnection(env, projectId, id, requireActive = true) {
  const row = await env.DB.prepare('SELECT * FROM kb_connections WHERE project_id=? AND id=?').bind(projectId, id).first();
  if (!row) throw problem('connection_missing', 404);
  if (requireActive && row.status === 'revoked') throw problem('connection_revoked', 409);
  if (row.provider !== 'github' || row.scope !== SCOPE) throw problem('connection_missing', 404);
  repositoryName(row.repository);
  return row;
}
async function encryptionKey(env) {
  try {
    const keyBytes = Uint8Array.from(atob(env.CONNECTION_SECRET || ''), c => c.charCodeAt(0));
    if (keyBytes.length !== 32) throw new Error();
    return await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
  } catch { throw problem('connection_secret', 503); }
}
async function seal(env, token, projectId, connectionId) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(`${projectId}:${connectionId}`)},
    await encryptionKey(env), enc.encode(token));
  return `v1.${btoa(String.fromCharCode(...iv))}.${btoa(String.fromCharCode(...new Uint8Array(ciphertext)))}`;
}
async function unseal(env, row) {
  if (row.credential_kind === 'public') return null;
  try {
    const [version, ivText, cipherText] = row.token_ciphertext.split('.');
    if (version !== 'v1') throw new Error();
    const iv = Uint8Array.from(atob(ivText), c => c.charCodeAt(0));
    const ciphertext = Uint8Array.from(atob(cipherText), c => c.charCodeAt(0));
    const decoded = await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:enc.encode(`${row.project_id}:${row.id}`)},
      await encryptionKey(env), ciphertext);
    return new TextDecoder().decode(decoded);
  } catch { throw problem('credential_unavailable', 503); }
}
async function boundedJSON(response) {
  if (+response.headers.get('content-length') > MAX_BYTES) {
    await response.body?.cancel(); throw problem('github_invalid');
  }
  const reader = response.body?.getReader();
  if (!reader) throw problem('github_invalid');
  let length = 0; const chunks = [];
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      length += value.length;
      if (length > MAX_BYTES) { await reader.cancel(); throw problem('github_invalid'); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) { if (error?.code) throw error; throw problem('github_invalid'); }
}
async function github(repository, token, issues = false) {
  // Repository is validated both on setup and on every stored-record use. No
  // input can supply a hostname, query, fragment, redirect, or arbitrary path.
  const safeName = repositoryName(repository);
  const path = `/repos/${safeName}${issues ? '/issues?state=open&sort=updated&direction=desc&per_page=30' : ''}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const response = await fetch(API + path, {method:'GET',redirect:'manual',signal:controller.signal,headers:{
      accept:'application/vnd.github+json','x-github-api-version':'2022-11-28','user-agent':'KayroInter-ReadOnly-Connector',
      ...(token ? {authorization:`Bearer ${token}`} : {}),
    }});
    if (response.status >= 300 && response.status < 400) throw problem('github_redirect');
    if (response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')) throw problem('github_rate_limited', 429);
    if (response.status === 401 || response.status === 403) throw problem('github_denied');
    if (response.status === 404) throw problem('github_missing');
    if (!response.ok) throw problem('github_unavailable');
    return await boundedJSON(response);
  } catch (error) {
    if (controller.signal.aborted) throw problem('github_timeout', 504);
    if (error?.code && messageFor[error.code]) throw error;
    throw problem('github_unavailable');
  } finally { clearTimeout(timer); }
}
function safeRepository(data, repository) {
  if (!data || typeof data.id !== 'number' || !Number.isSafeInteger(data.id) || data.id <= 0 ||
      typeof data.full_name !== 'string' || data.full_name.toLowerCase() !== repository.toLowerCase()) throw problem('github_invalid');
  return { id:data.id, full_name:repository, name:repository.split('/')[1], description:clip(data.description,2000),
    private:data.private === true, html_url:`https://github.com/${repository}`,
    open_issues_count:Number.isSafeInteger(data.open_issues_count) && data.open_issues_count >= 0 ? data.open_issues_count : null,
    default_branch:clip(data.default_branch,200) };
}
function safeIssues(data, repository) {
  if (!Array.isArray(data) || data.length > 30) throw problem('github_invalid');
  return data.filter(item => !item?.pull_request).map(item => {
    if (!item || !Number.isSafeInteger(item.number) || item.number <= 0 || !Number.isSafeInteger(item.id) || item.id <= 0 ||
        typeof item.title !== 'string' || item.state !== 'open') throw problem('github_invalid');
    return { id:item.id, number:item.number, title:clip(item.title,500), body:clip(item.body,6000),
      state:'open', html_url:`https://github.com/${repository}/issues/${item.number}`,
      updated_at:typeof item.updated_at === 'string' && !Number.isNaN(Date.parse(item.updated_at)) ? item.updated_at : null,
      labels:Array.isArray(item.labels) ? item.labels.slice(0,12).map(x => clip(typeof x === 'string' ? x : x?.name,100)) : [] };
  });
}
async function recordFailure(env, row, error) {
  const code = messageFor[error.code] ? error.code : 'github_unavailable';
  await env.DB.prepare("UPDATE kb_connections SET status='error',last_error=?,checked_at=? WHERE project_id=? AND id=? AND status!='revoked'")
    .bind(messageFor[code],Date.now(),row.project_id,row.id).run();
}
async function checkConnection(env, row) {
  try {
    const token = await unseal(env,row);
    const data = safeRepository(await github(row.repository,token),row.repository);
    // Metadata access alone does not prove the advertised issue-read scope.
    safeIssues(await github(row.repository,token,true),row.repository);
    await env.DB.prepare("UPDATE kb_connections SET status='healthy',repository_json=?,last_error=NULL,checked_at=? WHERE project_id=? AND id=? AND status!='revoked'")
      .bind(JSON.stringify(data),Date.now(),row.project_id,row.id).run();
    return publicConnection(await getConnection(env,row.project_id,row.id));
  } catch(error) { await recordFailure(env,row,error); throw error; }
}
function unpackRead(row) {
  return {id:row.id,project_id:row.project_id,connection_id:row.connection_id,repository:JSON.parse(row.repository_json),
    issues:JSON.parse(row.issues_json),source_refs:JSON.parse(row.source_refs_json),checked_at:row.checked_at,
    issue_count:row.issue_count,truncated:!!row.truncated,scope:SCOPE,external_writes:false};
}
/** Fetch and persist a bounded source snapshot; callers must pass the owning
 * project id. External read-only operations can be retried without side effects. */
export async function readGithub(env, projectId, connectionId, requestKey = rid(24)) {
  if (typeof requestKey !== 'string' || !/^[A-Za-z0-9_-]{8,120}$/.test(requestKey)) throw problem('invalid_request_id',400);
  const row = await getConnection(env, projectId, connectionId);
  const prior = await env.DB.prepare('SELECT * FROM kb_connection_reads WHERE project_id=? AND connection_id=? AND request_key=?')
    .bind(projectId,connectionId,requestKey).first();
  if (prior) { const read = unpackRead(prior); return {connection:publicConnection(row),repository:read.repository,issues:read.issues,checked_at:read.checked_at,read}; }
  try {
    const token = await unseal(env,row);
    const repository = safeRepository(await github(row.repository,token),row.repository);
    const data = await github(row.repository,token,true);
    const issues = safeIssues(data,row.repository);
    const checkedAt = Date.now(), id = rid(20);
    const sourceRefs = [{kind:'github_repository',url:repository.html_url,repository:row.repository},
      ...issues.map(x => ({kind:'github_issue',url:x.html_url,number:x.number,updated_at:x.updated_at}))];
    // A transaction and guarded INSERT prevent a concurrently revoked connection
    // from being restored or gaining a post-revocation source snapshot.
    await env.DB.batch([
      env.DB.prepare("UPDATE kb_connections SET status='healthy',repository_json=?,last_error=NULL,checked_at=? WHERE project_id=? AND id=? AND status!='revoked'")
        .bind(JSON.stringify(repository),checkedAt,projectId,row.id),
      env.DB.prepare(`INSERT INTO kb_connection_reads(id,project_id,connection_id,request_key,repository_json,issues_json,source_refs_json,checked_at,issue_count,truncated)
        SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM kb_connections WHERE project_id=? AND id=? AND status='healthy')
        ON CONFLICT(project_id,connection_id,request_key) DO NOTHING`)
        .bind(id,projectId,row.id,requestKey,JSON.stringify(repository),JSON.stringify(issues),JSON.stringify(sourceRefs),checkedAt,issues.length,data.length === 30 ? 1 : 0,projectId,row.id),
    ]);
    const saved = await env.DB.prepare('SELECT * FROM kb_connection_reads WHERE project_id=? AND connection_id=? AND request_key=?').bind(projectId,row.id,requestKey).first();
    if (!saved) throw problem('connection_revoked',409);
    const connection = publicConnection(await getConnection(env,projectId,row.id));
    const read = unpackRead(saved);
    return {connection,repository:read.repository,issues:read.issues,checked_at:read.checked_at,read};
  } catch(error) { await recordFailure(env,row,error); throw error; }
}

/** Route is called only after the parent router verifies project ownership. */
export async function connectionRoute(request, env, project, tail = '') {
  const projectId = typeof project === 'string' ? project : project.id;
  const parts = (Array.isArray(tail) ? tail.join('/') : String(tail)).replace(/^\/+|\/+$/g,'').split('/').filter(Boolean);
  if (parts[0] !== 'connections') return null;
  parts.shift();
  const [id,action,readId] = parts;
  try {
    if (request.method === 'GET' && !id) {
      const rows = await env.DB.prepare('SELECT * FROM kb_connections WHERE project_id=? ORDER BY created_at DESC LIMIT 100').bind(projectId).all();
      return json({connections:rows.results.map(publicConnection)});
    }
    if (request.method === 'POST' && !id) {
      const input = await body(request,3000);
      if (!input || typeof input !== 'object' || Array.isArray(input)) return fail(400,'invalid','Expected a connection object.');
      if (input.provider !== 'github') return fail(400,'invalid_provider','Only the read-only GitHub connector is available.');
      const repository = repositoryName(input.repository), connectionId = rid(20), now = Date.now();
      let token = null, encrypted = null;
      if (input.token !== undefined) {
        if (typeof input.token !== 'string' || !/^[A-Za-z0-9_]{10,500}$/.test(input.token)) throw problem('invalid_token',400);
        token = input.token; encrypted = await seal(env,token,projectId,connectionId);
      }
      // Verify the actual project-supplied credential (or unauthenticated public
      // access), including Issues read permission, before declaring it healthy.
      const repo = safeRepository(await github(repository,token),repository);
      safeIssues(await github(repository,token,true),repository);
      await env.DB.prepare(`INSERT INTO kb_connections(id,project_id,provider,repository,scope,credential_kind,token_ciphertext,status,repository_json,created_at,checked_at)
        VALUES(?,?,'github',?,?,?,?,'healthy',?,?,?)`).bind(connectionId,projectId,repository,SCOPE,token ? 'token':'public',encrypted,JSON.stringify(repo),now,Date.now()).run();
      return json({connection:publicConnection(await getConnection(env,projectId,connectionId))},201);
    }
    if (parts.length > 3 || !id) return fail(404,'not_found','Connection route not found.');
    const row = await getConnection(env,projectId,id,false);
    if (request.method === 'POST' && action === 'revoke' && parts.length === 2) {
      await env.DB.prepare("UPDATE kb_connections SET status='revoked',token_ciphertext=NULL,revoked_at=COALESCE(revoked_at,?),last_error=NULL WHERE project_id=? AND id=?")
        .bind(Date.now(),projectId,id).run();
      return json({connection:publicConnection(await getConnection(env,projectId,id,false))});
    }
    if (request.method === 'POST' && action === 'check' && parts.length === 2) {
      return json({connection:await checkConnection(env,await getConnection(env,projectId,id))});
    }
    if (request.method === 'POST' && action === 'read' && parts.length === 2) {
      const input = await body(request,1000);
      if (!input || typeof input !== 'object' || Array.isArray(input)) return fail(400,'invalid','Expected an action object.');
      return json(await readGithub(env,projectId,id,input.request_id));
    }
    if (request.method === 'GET' && action === 'reads') {
      if (readId) {
        const read = await env.DB.prepare('SELECT * FROM kb_connection_reads WHERE project_id=? AND connection_id=? AND id=?').bind(projectId,id,readId).first();
        return read ? json({read:unpackRead(read)}) : fail(404,'not_found','Saved connection read not found.');
      }
      const reads = await env.DB.prepare('SELECT * FROM kb_connection_reads WHERE project_id=? AND connection_id=? ORDER BY checked_at DESC LIMIT 50').bind(projectId,id).all();
      return json({reads:reads.results.map(row => ({id:row.id,connection_id:row.connection_id,checked_at:row.checked_at,issue_count:row.issue_count,truncated:!!row.truncated,source_refs:JSON.parse(row.source_refs_json)}))});
    }
    return fail(404,'not_found','Connection route not found.');
  } catch(error) {
    return fail(error.status || 502,messageFor[error.code] ? error.code : 'connection_failed',
      messageFor[error.code] || (error.status === 400 ? 'Invalid connection request.' : 'Connection operation failed.'));
  }
}
