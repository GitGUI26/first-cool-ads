/*
 * Self-hosted accounts for Cool Tutoring Hub.
 *
 * Accounts, sessions and profiles live in one Durable Object (SQLite-backed
 * key/value storage), so the site no longer needs an outside account service.
 * Passwords are hashed with PBKDF2-SHA256 and never leave this object.
 *
 * The Worker checks every signed-in request here: /verify turns an opaque
 * session token into the member (id, name, avatar, bio, owner flag).
 */

const USERNAME_RE = /^[A-Za-z0-9_.-]{1,24}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_MIN = 6;
const PASSWORD_MAX = 200;
// Cloudflare Workers rejects PBKDF2 counts above 100,000, so this is the
// strongest setting the runtime allows.
const PBKDF2_ITERATIONS = 100000;
const RENAME_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_PROFILE_BYTES = 1200000;
const SESSION_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
const OWNER_USERNAME = 'cool';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}

function errorResponse(code, message, status = 400) {
  return json({ error: message, code, message }, status);
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(String(value || ''));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function randomHex(bytes) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  let out = '';
  for (let i = 0; i < data.length; i++) out += ('0' + data[i].toString(16)).slice(-2);
  return out;
}

async function deriveHash(password, saltB64) {
  const salt = saltB64 ? base64ToBytes(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    key,
    256
  );
  return { salt: bytesToBase64(salt), hash: bytesToBase64(new Uint8Array(bits)) };
}

async function passwordMatches(password, record) {
  if (!record || !record.salt || !record.hash) return false;
  const check = await deriveHash(password, record.salt);
  const a = String(check.hash);
  const b = String(record.hash);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function usernameKey(value) {
  return String(value == null ? '' : value).trim().toLowerCase();
}

function cleanUsername(value) {
  const name = String(value == null ? '' : value).trim();
  return USERNAME_RE.test(name) ? name : '';
}

function cleanEmail(value) {
  const email = String(value == null ? '' : value).trim().toLowerCase();
  return EMAIL_RE.test(email) && email.length <= 254 ? email : '';
}

function publicUser(record) {
  return {
    id: record.id,
    email: record.email,
    created_at: record.createdAt,
    user_metadata: { username: record.username },
    app_metadata: {}
  };
}

function accountRow(record) {
  return {
    id: record.id,
    username: record.username,
    created_at: record.createdAt,
    last_sign_in_at: record.lastSignInAt || '',
    is_admin: !!record.admin
  };
}

export class AccountStore {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  storage() {
    return this.state.storage;
  }

  async findById(id) {
    if (!id) return null;
    return (await this.storage().get('user:' + id)) || null;
  }

  async findByEmail(email) {
    const clean = cleanEmail(email);
    if (!clean) return null;
    const id = await this.storage().get('email:' + clean);
    return id ? this.findById(id) : null;
  }

  async findByUsername(name) {
    const key = usernameKey(name);
    if (!key) return null;
    const id = await this.storage().get('name:' + key);
    return id ? this.findById(id) : null;
  }

  async tokenRecord(token) {
    if (!token) return null;
    return (await this.storage().get('sess:' + token)) || null;
  }

  async verifyToken(token) {
    const session = await this.tokenRecord(token);
    if (!session) return null;
    if (Date.now() - Number(session.at || 0) > SESSION_MAX_AGE_MS) {
      await this.storage().delete('sess:' + token);
      return null;
    }
    const record = await this.findById(session.id);
    if (!record) return null;
    const profile = (await this.storage().get('prof:' + record.id)) || null;
    const data = profile && profile.data && typeof profile.data === 'object' ? profile.data : {};
    return {
      token,
      record,
      user: {
        id: record.id,
        name: record.username,
        avatar: typeof data.avatar === 'string' ? data.avatar : '',
        bio: typeof data.bio === 'string' ? data.bio : '',
        admin: !!record.admin
      }
    };
  }

  async sessionPayload(record) {
    const token = randomHex(32);
    await this.storage().put('sess:' + token, { id: record.id, at: Date.now() });
    return {
      access_token: token,
      // Both fields stay so the existing session-sharing code keeps working.
      refresh_token: token,
      token_type: 'bearer',
      expires_at: Math.floor((Date.now() + SESSION_MAX_AGE_MS) / 1000),
      user: publicUser(record)
    };
  }

  async handleSignup(request) {
    let body = {};
    try { body = await request.json(); } catch (error) {}
    const username = cleanUsername(body.username);
    if (!username) return errorResponse('22023', 'Use 1-24 letters, numbers, periods, dashes, or underscores.');
    const password = String(body.password == null ? '' : body.password);
    if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
      return errorResponse('22023', 'Use a password with at least 6 characters.');
    }
    let email = cleanEmail(body.email);
    if (!email) email = 'u' + randomHex(8) + '@local.site';
    if (await this.findByUsername(username)) {
      return errorResponse('23505', 'That username is already taken. Pick another one.', 409);
    }
    if (await this.findByEmail(email)) {
      return errorResponse('23505', 'That account already exists. Sign in instead.', 409);
    }
    const total = await this.storage().get('stats:users');
    const hasOwner = await this.storage().get('stats:owner');
    const secret = await deriveHash(password, null);
    const record = {
      id: crypto.randomUUID(),
      username,
      usernameKey: usernameKey(username),
      email,
      salt: secret.salt,
      hash: secret.hash,
      admin: !hasOwner || usernameKey(username) === OWNER_USERNAME,
      createdAt: new Date().toISOString(),
      usernameChangedAt: '',
      lastSignInAt: new Date().toISOString()
    };
    await this.storage().put('user:' + record.id, record);
    await this.storage().put('name:' + record.usernameKey, record.id);
    await this.storage().put('email:' + record.email, record.id);
    await this.storage().put('stats:users', Number(total || 0) + 1);
    if (record.admin) await this.storage().put('stats:owner', record.id);
    const session = await this.sessionPayload(record);
    return json({ user: publicUser(record), session });
  }

  async handleSignin(request) {
    let body = {};
    try { body = await request.json(); } catch (error) {}
    const password = String(body.password == null ? '' : body.password);
    let record = await this.findByEmail(body.email);
    if (!record && body.username) record = await this.findByUsername(body.username);
    if (!record) return errorResponse('invalid_credentials', 'Username or password is incorrect.', 400);
    if (!password || !(await passwordMatches(password, record))) {
      return errorResponse('invalid_credentials', 'Username or password is incorrect.', 400);
    }
    record.lastSignInAt = new Date().toISOString();
    await this.storage().put('user:' + record.id, record);
    const session = await this.sessionPayload(record);
    return json({ user: publicUser(record), session });
  }

  async handleSession(request) {
    let body = {};
    try { body = await request.json(); } catch (error) {}
    const found = await this.verifyToken(String(body.token || ''));
    if (!found) return errorResponse('42501', 'Your session expired. Sign in again and retry.', 401);
    return json({ user: publicUser(found.record) });
  }

  async handleSignout(request) {
    let body = {};
    try { body = await request.json(); } catch (error) {}
    const token = String(body.token || '');
    if (token) await this.storage().delete('sess:' + token);
    return json({ ok: true });
  }

  async handleVerify(request) {
    let body = {};
    try { body = await request.json(); } catch (error) {}
    const found = await this.verifyToken(String(body.token || ''));
    if (!found) return json({ user: null });
    return json({ user: found.user });
  }

  async handleResolve(request) {
    let body = {};
    try { body = await request.json(); } catch (error) {}
    const record = await this.findByUsername(body.candidate);
    return json({ email: record ? record.email : null });
  }

  async handleAvailable(request) {
    let body = {};
    try { body = await request.json(); } catch (error) {}
    const name = cleanUsername(body.candidate);
    if (!name) return json({ available: false });
    return json({ available: !(await this.findByUsername(name)) });
  }

  async requireAdmin(token) {
    const found = await this.verifyToken(String(token || ''));
    if (!found) return { error: errorResponse('42501', 'Your session expired. Sign in again and retry.', 401) };
    if (!found.record.admin) return { error: errorResponse('42501', 'Owner access required.', 403) };
    return { found };
  }

  async handleRename(request, body) {
    const token = String(body.token || '');
    const found = await this.verifyToken(token);
    if (!found) return errorResponse('42501', 'Your session expired. Sign in again and retry.', 401);
    const name = cleanUsername(body.username || body.candidate);
    if (!name) return errorResponse('22023', 'Use 1-24 letters, numbers, periods, dashes, or underscores.');
    const record = found.record;
    if (usernameKey(name) !== record.usernameKey) {
      const existing = await this.findByUsername(name);
      if (existing) return errorResponse('23505', 'That username is already taken. Pick another one.', 409);
      if (!record.admin && record.usernameChangedAt) {
        const since = Date.parse(record.usernameChangedAt);
        if (Number.isFinite(since) && Date.now() - since < RENAME_COOLDOWN_MS) {
          return errorResponse('P0001', 'username_change_rate_limited', 429);
        }
      }
      await this.storage().delete('name:' + record.usernameKey);
      record.username = name;
      record.usernameKey = usernameKey(name);
      if (!record.admin) record.usernameChangedAt = new Date().toISOString();
      await this.storage().put('user:' + record.id, record);
      await this.storage().put('name:' + record.usernameKey, record.id);
      const profile = (await this.storage().get('prof:' + record.id)) || null;
      if (profile) {
        profile.username = name;
        await this.storage().put('prof:' + record.id, profile);
      }
    }
    return json({ username: record.username });
  }

  async removeAccount(record) {
    const sessions = await this.storage().list({ prefix: 'sess:' });
    for (const [key, value] of sessions) {
      if (value && value.id === record.id) await this.storage().delete(key);
    }
    await this.storage().delete('name:' + record.usernameKey);
    await this.storage().delete('email:' + record.email);
    await this.storage().delete('prof:' + record.id);
    await this.storage().delete('user:' + record.id);
    const total = await this.storage().get('stats:users');
    await this.storage().put('stats:users', Math.max(0, Number(total || 0) - 1));
    if ((await this.storage().get('stats:owner')) === record.id) {
      await this.storage().delete('stats:owner');
    }
  }

  async handleDelete(request, body) {
    const found = await this.verifyToken(String(body.token || ''));
    if (!found) return errorResponse('42501', 'Your session expired. Sign in again and retry.', 401);
    await this.removeAccount(found.record);
    return json({ ok: true });
  }

  async handleProfileGet(request, body) {
    const found = await this.verifyToken(String(body.token || ''));
    if (!found) return errorResponse('42501', 'Your session expired. Sign in again and retry.', 401);
    const profile = (await this.storage().get('prof:' + found.record.id)) || null;
    if (!profile) return json({ profile: null });
    return json({ profile: {
      username: profile.username || found.record.username,
      data: profile.data && typeof profile.data === 'object' ? profile.data : {},
      updated_at: profile.updated_at || ''
    } });
  }

  async handleProfilePut(request, body) {
    const found = await this.verifyToken(String(body.token || ''));
    if (!found) return errorResponse('42501', 'Your session expired. Sign in again and retry.', 401);
    const data = body.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : {};
    const payload = {
      username: found.record.username,
      data,
      updated_at: new Date().toISOString()
    };
    const size = JSON.stringify(payload).length;
    if (size > MAX_PROFILE_BYTES) {
      return errorResponse('54000', 'That profile is too large to save.', 413);
    }
    await this.storage().put('prof:' + found.record.id, payload);
    return json({ ok: true, updated_at: payload.updated_at });
  }

  async handleAdminList(request, body) {
    const gate = await this.requireAdmin(body.token);
    if (gate.error) return gate.error;
    const users = await this.storage().list({ prefix: 'user:' });
    const rows = [];
    for (const [, record] of users) {
      if (record && record.id) rows.push(accountRow(record));
    }
    rows.sort((a, b) => String(a.username).localeCompare(String(b.username)));
    return json({ accounts: rows });
  }

  async handleAdminSet(request, body) {
    const gate = await this.requireAdmin(body.token);
    if (gate.error) return gate.error;
    const target = await this.findById(String(body.target || ''));
    if (!target) return errorResponse('P0002', 'Account not found.', 404);
    const makeAdmin = body.make_admin === true || body.makeAdmin === true;
    if (target.id === gate.found.record.id && !makeAdmin) {
      return errorResponse('P0001', 'The owner cannot remove their own access.', 400);
    }
    target.admin = makeAdmin;
    await this.storage().put('user:' + target.id, target);
    if (target.admin) await this.storage().put('stats:owner', target.id);
    else if ((await this.storage().get('stats:owner')) === target.id) await this.storage().delete('stats:owner');
    return json({ ok: true, is_admin: target.admin });
  }

  async handleAdminRename(request, body) {
    const gate = await this.requireAdmin(body.token);
    if (gate.error) return gate.error;
    const target = await this.findById(String(body.target || ''));
    if (!target) return errorResponse('P0002', 'Account not found.', 404);
    const name = cleanUsername(body.username || body.candidate);
    if (!name) return errorResponse('22023', 'Use 1-24 letters, numbers, periods, dashes, or underscores.');
    if (usernameKey(name) !== target.usernameKey) {
      if (await this.findByUsername(name)) {
        return errorResponse('23505', 'That username is already taken. Pick another one.', 409);
      }
      await this.storage().delete('name:' + target.usernameKey);
      target.username = name;
      target.usernameKey = usernameKey(name);
      await this.storage().put('user:' + target.id, target);
      await this.storage().put('name:' + target.usernameKey, target.id);
      const profile = (await this.storage().get('prof:' + target.id)) || null;
      if (profile) {
        profile.username = name;
        await this.storage().put('prof:' + target.id, profile);
      }
    }
    return json({ username: target.username });
  }

  async handleAdminDelete(request, body) {
    const gate = await this.requireAdmin(body.token);
    if (gate.error) return gate.error;
    const target = await this.findById(String(body.target || ''));
    if (!target) return errorResponse('P0002', 'Account not found.', 404);
    if (target.id === gate.found.record.id) {
      return errorResponse('P0001', 'The owner cannot delete their own account here.', 400);
    }
    await this.removeAccount(target);
    return json({ ok: true });
  }

  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
    let body = {};
    try { body = await request.clone().json(); } catch (error) {}

    if (pathname === '/signup') return this.handleSignup(request);
    if (pathname === '/signin') return this.handleSignin(request);
    if (pathname === '/session') return this.handleSession(request);
    if (pathname === '/signout') return this.handleSignout(request);
    if (pathname === '/verify') return this.handleVerify(request);
    if (pathname === '/resolve') return this.handleResolve(request);
    if (pathname === '/available') return this.handleAvailable(request);
    if (pathname === '/rename') return this.handleRename(request, body);
    if (pathname === '/delete') return this.handleDelete(request, body);
    if (pathname === '/profile-get') return this.handleProfileGet(request, body);
    if (pathname === '/profile-put') return this.handleProfilePut(request, body);
    if (pathname === '/admin-list') return this.handleAdminList(request, body);
    if (pathname === '/admin-set') return this.handleAdminSet(request, body);
    if (pathname === '/admin-rename') return this.handleAdminRename(request, body);
    if (pathname === '/admin-delete') return this.handleAdminDelete(request, body);
    return json({ error: 'Not found.' }, 404);
  }
}
