import bare from './proxy/bare.js';

const DEFAULT_SUPABASE_URL = 'https://wpefdqygzqoipbsborqk.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_IJ6zRJBgC7HLhcFCLpZn9g_rKEl2npg';
const MAX_MESSAGE_LENGTH = 500;
const MAX_HISTORY = 100;
const MAX_MEMBERS = 60;
const MAX_AVATAR_LENGTH = 12000;
const MAX_BIO_LENGTH = 160;
const MAX_FRIENDS = 50;
const MAX_FRIEND_REQUESTS = 30;
const MAX_DM_HISTORY = 100;
const MAX_NOTIFICATIONS = 40;
const MAX_DIRECTORY = 5000;
const MAX_MENTIONS = 5;
const MESSAGE_COOLDOWN_MS = 2200;
const DM_COOLDOWN_MS = 700;
const FRIEND_REQUEST_COOLDOWN_MS = 1400;
const DAILY_POINTS = 15;
const MAX_POINTS = 1000000000;
const MAX_POINT_TRANSFER = 1000000;

const SLUR_ROOTS = [
  'nigger', 'nigga', 'faggot', 'fagot', 'fag', 'kike', 'spic', 'chink',
  'wetback', 'beaner', 'coon', 'gook', 'paki', 'raghead', 'towelhead',
  'tranny', 'shemale', 'retard', 'redskin', 'darkie', 'dyke', 'jap'
];
const SLUR_EXCEPTIONS = new Set(['niger', 'nigeria', 'nigerian']);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    }
  });
}

function filterKey(value) {
  return String(value == null ? '' : value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\u0430]/g, 'a').replace(/[\u0435]/g, 'e').replace(/[\u043e]/g, 'o')
    .replace(/[\u0440]/g, 'p').replace(/[\u0441]/g, 'c').replace(/[\u0443]/g, 'y')
    .replace(/[\u0445]/g, 'x').replace(/[\u0456\u0457]/g, 'i').replace(/[\u0455]/g, 's')
    .replace(/[@4]/g, 'a').replace(/[1!|]/g, 'i').replace(/3/g, 'e')
    .replace(/0/g, 'o').replace(/[$5]/g, 's').replace(/7/g, 't')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function compactWord(word) {
  return String(word || '').replace(/(.)\1+/g, '$1');
}

function isSlurWord(word) {
  if (!word || SLUR_EXCEPTIONS.has(word)) return false;
  const forms = [word, compactWord(word)];
  return forms.some(form => SLUR_ROOTS.some(root => {
    const compactRoot = compactWord(root);
    const variants = [root, compactRoot, root + 's', root + 'ers'];
    if (root === 'retard') variants.push('retarded');
    if (root === 'fag' || root === 'fagot') variants.push('fagot', 'fagots');
    return variants.indexOf(form) !== -1;
  }));
}

export function hasBlockedLanguage(value) {
  const words = filterKey(value).split(/\s+/).filter(Boolean);
  if (!words.length) return false;
  const candidates = words.slice();
  for (let i = 0; i < words.length; i++) {
    if (words[i].length !== 1) continue;
    let joined = '';
    for (let j = i; j < words.length && words[j].length === 1; j++) {
      joined += words[j];
      if (joined.length >= 3) candidates.push(joined);
    }
  }
  return candidates.some(isSlurWord);
}

function cleanName(value) {
  const name = String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24) || 'player';
  return hasBlockedLanguage(name) ? 'player' : name;
}

function cleanAvatar(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw || raw.length > MAX_AVATAR_LENGTH) return '';
  if (!/^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/i.test(raw)) return '';
  return raw;
}

function cleanBio(value) {
  const bio = String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_BIO_LENGTH);
  return hasBlockedLanguage(bio) ? '' : bio;
}

function cleanClientId(value) {
  const id = String(value == null ? '' : value).trim();
  return /^[A-Za-z0-9_-]{8,80}$/.test(id) ? id : '';
}

function cleanId(value) {
  const id = String(value == null ? '' : value).trim();
  return id.length <= 80 && /^[A-Za-z0-9_-]+$/.test(id) ? id : '';
}

function cleanPointsAmount(value, allowNegative, limit) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || Math.floor(amount) !== amount || amount === 0) return null;
  if (!allowNegative && amount < 0) return null;
  if (Math.abs(amount) > (limit || MAX_POINT_TRANSFER)) return null;
  return amount;
}

function nameKey(value) {
  return String(value == null ? '' : value).trim().normalize('NFKC').toLowerCase();
}

function profileOf(user) {
  const profile = {
    id: String((user && user.id) || ''),
    name: cleanName(user && user.name),
    avatar: cleanAvatar(user && user.avatar)
  };
  if (user && user.bio !== undefined) profile.bio = cleanBio(user.bio);
  return profile;
}

function friendEntry(value) {
  const id = cleanId(value && value.id);
  if (!id) return null;
  return {
    id,
    name: cleanName(value && value.name),
    avatar: cleanAvatar(value && value.avatar),
    bio: cleanBio(value && value.bio),
    at: Number(value && value.at) || 0
  };
}

function socialState(value) {
  const social = { friendships: {}, requests: {} };
  if (!value || typeof value !== 'object') return social;
  const friendships = value.friendships && typeof value.friendships === 'object' ? value.friendships : {};
  Object.keys(friendships).forEach(rawOwnerId => {
    const ownerId = cleanId(rawOwnerId);
    if (!ownerId) return;
    const list = Array.isArray(friendships[rawOwnerId]) ? friendships[rawOwnerId] : [];
    social.friendships[ownerId] = list.map(friendEntry).filter(Boolean).slice(0, MAX_FRIENDS);
  });
  const requests = value.requests && typeof value.requests === 'object' ? value.requests : {};
  Object.keys(requests).forEach(rawOwnerId => {
    const ownerId = cleanId(rawOwnerId);
    if (!ownerId) return;
    const list = Array.isArray(requests[rawOwnerId]) ? requests[rawOwnerId] : [];
    social.requests[ownerId] = list.map(item => {
      const from = friendEntry(item && item.from);
      return from ? { from, at: Number(item && item.at) || from.at || 0 } : null;
    }).filter(Boolean).slice(0, MAX_FRIEND_REQUESTS);
  });
  return social;
}

function addFriend(social, ownerId, person) {
  const owner = cleanId(ownerId);
  const friend = friendEntry(person);
  if (!owner || !friend) return;
  const list = Array.isArray(social.friendships[owner]) ? social.friendships[owner] : [];
  if (list.some(item => item.id === friend.id)) return;
  social.friendships[owner] = [friend, ...list].slice(0, MAX_FRIENDS);
}

function isFriend(social, userId, friendId) {
  const list = social.friendships[userId];
  return Array.isArray(list) && list.some(item => item.id === friendId);
}

function dmKey(a, b) {
  return 'dm:' + [String(a), String(b)].sort().join(':');
}

function chatHeaders(request) {
  const headers = new Headers(request.headers);
  // These operation headers are set only by authenticated routes after an
  // owner check; never let a caller smuggle them through a normal chat route.
  headers.delete('x-chat-admin-delete');
  headers.delete('x-chat-admin-purge');
  headers.delete('x-points-action');
  headers.delete('x-points-admin');
  return headers;
}

function pointsHeaders(request) {
  const headers = new Headers(request.headers);
  // The Worker derives these fields after checking the access token and admin
  // status. Strip anything a caller tried to inject first.
  headers.delete('x-chat-user');
  headers.delete('x-chat-admin-delete');
  headers.delete('x-chat-admin-purge');
  headers.delete('x-points-action');
  headers.delete('x-points-admin');
  return headers;
}

function sameOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch (error) {
    return false;
  }
}

function isWebSocketUpgrade(request) {
  const upgrade = request.headers.get('Upgrade');
  return typeof upgrade === 'string' && upgrade.toLowerCase() === 'websocket';
}

function bearerToken(request) {
  const auth = request.headers.get('Authorization') || '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

async function verifySupabaseUser(request, env) {
  const token = new URL(request.url).searchParams.get('token') || bearerToken(request) || '';
  if (!token || token.length < 20 || token.length > 5000) return null;
  const supabaseUrl = String(env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, '');
  const anonKey = String(env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY);
  let response;
  try {
    response = await fetch(supabaseUrl + '/auth/v1/user', {
      headers: {
        apikey: anonKey,
        authorization: 'Bearer ' + token
      }
    });
  } catch (error) {
    return null;
  }
  if (!response.ok) return null;
  let data;
  try { data = await response.json(); } catch (error) { return null; }
  if (!data || !data.id) return null;
  const meta = data.user_metadata && typeof data.user_metadata === 'object' ? data.user_metadata : {};
  const fallback = String(data.email || '').split('@')[0] || 'player';
  return {
    id: String(data.id),
    name: cleanName(meta.username || meta.display_name || fallback),
    avatar: cleanAvatar(meta.avatar_thumb || meta.avatar)
  };
}

async function supabaseRpc(request, env, fn, body) {
  const token = new URL(request.url).searchParams.get('token') || bearerToken(request) || '';
  if (!token || token.length < 20 || token.length > 5000) return { data: null, error: 'not_authenticated' };
  const supabaseUrl = String(env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, '');
  const anonKey = String(env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY);
  let response;
  try {
    response = await fetch(supabaseUrl + '/rest/v1/rpc/' + encodeURIComponent(fn), {
      method: 'POST',
      headers: {
        apikey: anonKey,
        authorization: 'Bearer ' + token,
        'content-type': 'application/json'
      },
      body: JSON.stringify(body || {})
    });
  } catch (error) {
    return { data: null, error: 'network_error' };
  }
  let data = null;
  try { data = await response.json(); } catch (error) {}
  if (!response.ok) {
    return { data: null, error: (data && (data.message || data.hint || data.code)) || 'request_failed' };
  }
  return { data, error: null };
}

async function isSiteAdmin(request, env) {
  const result = await supabaseRpc(request, env, 'site_admin_status', {});
  return !result.error && result.data === true;
}

// A free Supabase project pauses after about a week of low database activity,
// and a paused project stops answering its hostname. This daily ping reads one
// row through PostgREST, which counts as database activity and keeps it awake.
const SUPABASE_PING_PATHS = ['/rest/v1/profiles?select=id&limit=1', '/auth/v1/health'];

async function pingSupabase(env) {
  const base = String(env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, '');
  const key = String(env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY);
  let last = 'not attempted';
  for (const path of SUPABASE_PING_PATHS) {
    try {
      const response = await fetch(base + path, {
        headers: { apikey: key, authorization: 'Bearer ' + key, 'cache-control': 'no-store' },
        signal: AbortSignal.timeout(15000)
      });
      last = path + ' -> ' + response.status;
      // Any answer proves the project is awake. 401/404 still means it replied.
      if (response.status < 500) {
        console.log('Supabase keep-awake ' + last);
        return { ok: true, detail: last };
      }
    } catch (error) {
      last = path + ' failed: ' + ((error && error.message) || 'unknown error');
      console.log('Supabase keep-awake ' + last);
    }
  }
  return { ok: false, detail: last };
}

async function forwardPoints(request, env, action, adminOnly) {
  const pathname = new URL(request.url).pathname;
  if (!chatOriginAllowed(request, pathname)) return json({ error: 'Origin not allowed.' }, 403);
  if (!env.CHAT_ROOM) return json({ error: 'Tokens are not available.' }, 503);
  const user = await verifySupabaseUser(request, env);
  if (!user) return json({ error: 'Sign in with an online account to use tokens.' }, 401);
  const admin = await isSiteAdmin(request, env);
  if (adminOnly && !admin) return json({ error: 'Owner access required.' }, 403);
  const headers = pointsHeaders(request);
  headers.set('x-chat-user', encodeURIComponent(JSON.stringify(user)));
  headers.set('x-points-action', action);
  headers.set('x-points-admin', admin ? '1' : '0');
  const id = env.CHAT_ROOM.idFromName('global');
  const room = env.CHAT_ROOM.get(id);
  try {
    return await room.fetch(new Request(request, { headers }));
  } catch (error) {
    return json({ error: 'Tokens could not be updated. Try again.' }, 500);
  }
}

function memberList(value) {
  if (!Array.isArray(value)) return [];
  return value.filter(item => item && item.id).map(item => ({
    id: String(item.id),
    name: cleanName(item.name),
    avatar: cleanAvatar(item.avatar),
    bio: cleanBio(item.bio),
    at: Number(item.at) || 0
  })).sort((a, b) => b.at - a.at).slice(0, MAX_MEMBERS);
}

function rememberMember(members, user, at) {
  if (!user || !user.id) return memberList(members);
  const normalized = memberList(members);
  const previous = normalized.find(item => String(item.id) === String(user.id));
  const next = normalized.filter(item => String(item.id) !== String(user.id));
  next.unshift({
    id: String(user.id),
    name: cleanName(user.name),
    avatar: cleanAvatar(user.avatar),
    bio: user.bio === undefined ? cleanBio(previous && previous.bio) : cleanBio(user.bio),
    at: at || Date.now()
  });
  return next.slice(0, MAX_MEMBERS);
}

export class ChatRoom {
  constructor(state, env) {
    this.ctx = state;
    this.env = env;
  }

  async readState() {
    let history = [];
    let members = [];
    try { history = (await this.ctx.storage.get('history')) || []; } catch (error) {}
    try { members = (await this.ctx.storage.get('members')) || []; } catch (error) {}
    history = Array.isArray(history) ? history.slice(-MAX_HISTORY) : [];
    members = memberList(members);
    return { history, members };
  }

  async readSocial() {
    let social = null;
    try { social = await this.ctx.storage.get('social'); } catch (error) {}
    return socialState(social);
  }

  async readDm(a, b) {
    let messages = [];
    try { messages = (await this.ctx.storage.get(dmKey(a, b))) || []; } catch (error) {}
    if (!Array.isArray(messages)) return [];
    return messages.filter(item => item && item.id && item.from && item.from.id && item.to).slice(-MAX_DM_HISTORY);
  }

  async readDirectory() {
    let directory = [];
    try { directory = (await this.ctx.storage.get('directory')) || []; } catch (error) {}
    if (!Array.isArray(directory)) return [];
    return directory.map(friendEntry).filter(Boolean).slice(0, MAX_DIRECTORY);
  }

  async rememberDirectoryUser(user) {
    const profile = profileOf(user);
    if (!profile.id) return null;
    const directory = await this.readDirectory();
    const previous = directory.find(item => item.id === profile.id);
    if (profile.bio === undefined) profile.bio = previous ? previous.bio : '';
    const key = nameKey(profile.name);
    const next = directory.filter(item => item.id !== profile.id && nameKey(item.name) !== key);
    next.unshift({ ...profile, at: Date.now() });
    try { await this.ctx.storage.put('directory', next.slice(0, MAX_DIRECTORY)); } catch (error) {}
    return profile;
  }

  async findDirectoryUser(value) {
    const target = String(value == null ? '' : value).trim().replace(/^@+/, '');
    if (!target) return null;
    const directory = await this.readDirectory();
    const key = nameKey(target);
    return directory.find(item => item.id === target) ||
      directory.find(item => nameKey(item.name) === key) || null;
  }

  async readPointsState() {
    let state = await this.ctx.storage.get('points');
    if (!state || typeof state !== 'object') state = {};
    if (!state.balances || typeof state.balances !== 'object') state.balances = {};
    if (!state.claims || typeof state.claims !== 'object') state.claims = {};
    return state;
  }

  async savePointsState(state) {
    await this.ctx.storage.put('points', state);
  }

  pointsBalance(state, userId) {
    const value = Number(state.balances[String(userId)] || 0);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  }

  async pointsSummary(user, isAdmin) {
    await this.rememberDirectoryUser(user);
    const state = await this.readPointsState();
    const id = String(user.id);
    const today = new Date().toISOString().slice(0, 10);
    return json({
      ok: true,
      balance: this.pointsBalance(state, id),
      dailyAmount: DAILY_POINTS,
      claimedToday: state.claims[id] === today,
      lastClaim: state.claims[id] || '',
      isAdmin: !!isAdmin
    });
  }

  async pointsClaim(user, isAdmin) {
    await this.rememberDirectoryUser(user);
    const id = String(user.id);
    return this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.readPointsState();
      const today = new Date().toISOString().slice(0, 10);
      let claimedNow = false;
      if (state.claims[id] !== today) {
        state.claims[id] = today;
        state.balances[id] = this.pointsBalance(state, id) + DAILY_POINTS;
        await this.savePointsState(state);
        claimedNow = true;
      }
      return json({
        ok: true,
        balance: this.pointsBalance(state, id),
        dailyAmount: DAILY_POINTS,
        claimedToday: true,
        claimedNow,
        lastClaim: state.claims[id] || today,
        isAdmin: !!isAdmin
      });
    });
  }

  async pointsPay(user, isAdmin, data) {
    const amount = cleanPointsAmount(data && data.amount, false);
    if (!amount) {
      if (Math.abs(Number(data && data.amount)) > MAX_POINT_TRANSFER) {
        return json({ error: 'You can send up to ' + MAX_POINT_TRANSFER.toLocaleString('en-US') + ' tokens in one payment.' }, 400);
      }
      return json({ error: 'Choose a whole number of tokens to send.' }, 400);
    }
    const target = await this.findDirectoryUser(data && (data.to || data.username));
    if (!target) {
      return json({ error: 'That username is not in the member directory yet. They need to open the site once.' }, 404);
    }
    if (String(target.id) === String(user.id)) return json({ error: 'You cannot pay yourself.' }, 400);
    await this.rememberDirectoryUser(user);
    const senderId = String(user.id);
    const targetId = String(target.id);
    return this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.readPointsState();
      const balance = this.pointsBalance(state, senderId);
      if (!isAdmin && balance < amount) {
        return json({ error: 'You do not have enough tokens for that payment.' }, 400);
      }
      if (!isAdmin) state.balances[senderId] = balance - amount;
      state.balances[targetId] = this.pointsBalance(state, targetId) + amount;
      await this.savePointsState(state);
      const recipientBalance = this.pointsBalance(state, targetId);
      await this.addNotification(targetId, {
        type: 'tokens',
        actor: profileOf(user),
        text: 'sent you ' + amount + (amount === 1 ? ' token.' : ' tokens.')
      }).catch(() => {});
      this.sendToUser(targetId, {
        type: 'tokens-received',
        from: profileOf(user),
        amount: amount,
        balance: recipientBalance
      });
      return json({
        ok: true,
        amount,
        balance: this.pointsBalance(state, senderId),
        recipient: { id: targetId, name: target.name },
        isAdmin: !!isAdmin
      });
    });
  }

  async pointsAdmin(user, data) {
    const amount = cleanPointsAmount(data && data.amount, true, MAX_POINTS);
    if (!amount) return json({ error: 'Choose a non-zero whole number of tokens.' }, 400);
    const targetId = cleanId(data && data.targetId);
    const rawTargetName = String(data && (data.targetUsername || data.target) || '').trim().replace(/^@+/, '');
    const targetName = rawTargetName ? cleanName(rawTargetName) : '';
    let target = null;
    if (targetId) {
      target = { id: targetId, name: targetName || targetId };
    } else if (targetName) {
      target = await this.findDirectoryUser(targetName);
    } else {
      target = { id: String(user.id), name: user.name };
    }
    if (!target) {
      return json({ error: 'That username is not in the member directory yet.' }, 404);
    }
    return this.ctx.blockConcurrencyWhile(async () => {
      const state = await this.readPointsState();
      const balance = this.pointsBalance(state, target.id);
      const next = Math.max(0, Math.min(MAX_POINTS, balance + amount));
      state.balances[target.id] = next;
      await this.savePointsState(state);
      return json({
        ok: true,
        target: { id: target.id, name: target.name, balance: next },
        balance: this.pointsBalance(state, user.id),
        isAdmin: true
      });
    });
  }

  async handlePoints(request, user, isAdmin, action) {
    if (action === 'summary') return this.pointsSummary(user, isAdmin);
    if (action === 'claim') return this.pointsClaim(user, isAdmin);
    let data = {};
    if (action === 'pay' || action === 'admin') {
      try { data = await request.json(); } catch (error) {}
    }
    if (action === 'pay') return this.pointsPay(user, isAdmin, data);
    if (action === 'admin') {
      if (!isAdmin) return json({ error: 'Owner access required.' }, 403);
      return this.pointsAdmin(user, data);
    }
    return json({ error: 'Unknown tokens action.' }, 404);
  }

  async resolveMentions(text, sender) {
    const source = String(text || '');
    const directory = await this.readDirectory();
    const byName = new Map(directory.map(item => [nameKey(item.name), item]));
    const mentions = [];
    const seen = new Set();
    const pattern = /(?:^|[^\w@])@([A-Za-z0-9_.-]{1,24})/g;
    let match;
    while ((match = pattern.exec(source)) && mentions.length < MAX_MENTIONS) {
      const key = nameKey(match[1]);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const target = byName.get(key);
      if (!target || String(target.id) === String(sender && sender.id)) continue;
      mentions.push({ id: target.id, name: target.name });
    }
    return mentions;
  }

  async readNotifications(userId) {
    const key = 'notifications:' + String(userId || '');
    let list = [];
    try { list = (await this.ctx.storage.get(key)) || []; } catch (error) {}
    if (!Array.isArray(list)) return [];
    return list.filter(item => item && item.id && item.type && item.actor && item.actor.id).slice(-MAX_NOTIFICATIONS);
  }

  async saveNotifications(userId, list) {
    await this.ctx.storage.put('notifications:' + String(userId || ''), list.slice(-MAX_NOTIFICATIONS));
  }

  async addNotification(userId, notification) {
    const id = String(userId || '');
    if (!id || !notification || !notification.type) return null;
    const actor = profileOf(notification.actor || {});
    if (!actor.id) return null;
    const list = await this.readNotifications(id);
    const now = Number(notification.at) || Date.now();
    if (notification.type === 'dm') {
      const existing = list.find(item => item.type === 'dm' && !item.read && item.actor.id === actor.id);
      if (existing) {
        existing.at = now;
        existing.text = String(notification.text || '').slice(0, 160);
        if (notification.messageId) existing.messageId = String(notification.messageId);
        existing.count = (Number(existing.count) || 0) + 1;
        await this.saveNotifications(id, list);
        this.sendToUser(id, { type: 'notification', notification: existing });
        return existing;
      }
    }
    const entry = {
      id: crypto.randomUUID(),
      type: String(notification.type),
      actor,
      text: String(notification.text || '').slice(0, 160),
      at: now,
      read: false
    };
    if (notification.messageId) entry.messageId = String(notification.messageId);
    if (notification.friendId) entry.friendId = String(notification.friendId);
    list.push(entry);
    await this.saveNotifications(id, list);
    this.sendToUser(id, { type: 'notification', notification: entry });
    return entry;
  }

  async markNotificationsRead(userId) {
    const id = String(userId || '');
    const list = await this.readNotifications(id);
    let changed = false;
    const next = list.map(item => {
      if (!item.read) {
        changed = true;
        return { ...item, read: true };
      }
      return item;
    });
    if (changed) {
      await this.saveNotifications(id, next);
      this.sendToUser(id, { type: 'notifications-read' });
    }
    return next;
  }

  async adminDeleteMessage(adminId, messageId, peerId) {
    const id = cleanId(messageId);
    if (!id) return { ok: false, error: 'Message not found.' };
    const admin = cleanId(adminId);
    const peer = cleanId(peerId);

    if (peer) {
      const messages = await this.readDm(admin, peer);
      const next = messages.filter(item => item.id !== id);
      if (next.length === messages.length) return { ok: false, error: 'Message not found.' };
      const key = dmKey(admin, peer);
      if (next.length) await this.ctx.storage.put(key, next);
      else await this.ctx.storage.delete(key);
      this.sendToUser(admin, { type: 'dm-message-deleted', messageId: id, peerId: peer });
      this.sendToUser(peer, { type: 'dm-message-deleted', messageId: id, peerId: admin });
      return { ok: true };
    }

    const state = await this.readState();
    const next = state.history.filter(item => item.id !== id);
    if (next.length === state.history.length) return { ok: false, error: 'Message not found.' };
    await this.ctx.storage.put('history', next);
    this.broadcast({ type: 'message-deleted', messageId: id });
    return { ok: true };
  }

  async purgeUser(userId) {
    const id = String(userId || '');
    if (!id) throw new Error('Missing user.');

    const state = await this.readState();
    const directoryEntries = await this.readDirectory();
    const knownAccount = directoryEntries.find(item => String(item && item.id) === id) ||
      (state.members || []).find(item => String(item && item.id) === id);
    if (knownAccount && nameKey(knownAccount.name) === 'cool') {
      const error = new Error('The @cool account cannot be deleted.');
      error.code = 'PROTECTED_ACCOUNT';
      throw error;
    }
    const history = state.history.filter(item => String(item && item.user && item.user.id) !== id);
    const members = state.members.filter(item => String(item && item.id) !== id);
    await this.ctx.storage.put('history', history);
    await this.ctx.storage.put('members', members);

    const social = await this.readSocial();
    let friendshipsRemoved = 0;
    let requestsRemoved = 0;
    Object.keys(social.friendships).forEach(ownerId => {
      if (ownerId === id) {
        friendshipsRemoved += social.friendships[ownerId].length;
        delete social.friendships[ownerId];
        return;
      }
      const before = social.friendships[ownerId].length;
      social.friendships[ownerId] = social.friendships[ownerId].filter(item => item.id !== id);
      friendshipsRemoved += before - social.friendships[ownerId].length;
    });
    Object.keys(social.requests).forEach(ownerId => {
      if (ownerId === id) {
        requestsRemoved += social.requests[ownerId].length;
        delete social.requests[ownerId];
        return;
      }
      const before = social.requests[ownerId].length;
      social.requests[ownerId] = social.requests[ownerId].filter(item => item.from.id !== id);
      requestsRemoved += before - social.requests[ownerId].length;
    });
    await this.ctx.storage.put('social', social);

    try {
      const points = await this.readPointsState();
      delete points.balances[id];
      delete points.claims[id];
      await this.savePointsState(points);
    } catch (error) {}

    const directory = await this.readDirectory();
    await this.ctx.storage.put('directory', directory.filter(item => String(item.id) !== id));
    const notificationKeys = await this.ctx.storage.list({ prefix: 'notifications:' });
    for (const [key, value] of notificationKeys) {
      if (key === 'notifications:' + id) {
        await this.ctx.storage.delete(key);
        continue;
      }
      const entries = Array.isArray(value) ? value : [];
      const next = entries.filter(item => String(item && item.actor && item.actor.id) !== id);
      if (next.length !== entries.length) await this.ctx.storage.put(key, next);
    }

    let directMessagesRemoved = 0;
    const conversations = await this.ctx.storage.list({ prefix: 'dm:' });
    for (const [key, value] of conversations) {
      const pair = String(key).slice(3).split(':');
      if (pair.indexOf(id) === -1) continue;
      const entries = Array.isArray(value) ? value : [];
      const next = entries.filter(item => String(item && item.from && item.from.id) !== id);
      if (next.length === entries.length) continue;
      directMessagesRemoved += entries.length - next.length;
      if (next.length) await this.ctx.storage.put(key, next);
      else await this.ctx.storage.delete(key);
    }

    const removed = {
      roomMessages: state.history.length - history.length,
      directMessages: directMessagesRemoved,
      friendships: friendshipsRemoved,
      requests: requestsRemoved
    };
    this.broadcast({ type: 'purge-user', userId: id, removed });
    return { ok: true, removed };
  }

  onlineUsers() {
    const online = new Map();
    for (const socket of this.ctx.getWebSockets()) {
      try {
        const attachment = socket.deserializeAttachment() || {};
        const user = attachment.user;
        if (user && user.id) online.set(String(user.id), profileOf(user));
      } catch (error) {}
    }
    return online;
  }

  socialFor(userId, social, online) {
    const id = String(userId || '');
    const friends = (social.friendships[id] || []).map(item => ({
      id: item.id,
      name: item.name,
      avatar: item.avatar,
      bio: item.bio || '',
      at: item.at,
      online: online.has(item.id)
    })).sort((a, b) => (Number(b.online) - Number(a.online)) || a.name.localeCompare(b.name));
    const requests = (social.requests[id] || []).map(item => ({
      id: item.from.id,
      name: item.from.name,
      avatar: item.from.avatar,
      bio: item.from.bio || '',
      at: item.at,
      online: online.has(item.from.id)
    })).sort((a, b) => (Number(b.online) - Number(a.online)) || (b.at - a.at));
    return { friends, requests };
  }

  sendSocket(ws, payload) {
    try { ws.send(JSON.stringify(payload)); } catch (error) {}
  }

  sendToUser(userId, payload) {
    const id = String(userId || '');
    if (!id) return;
    const message = JSON.stringify(payload);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        const attachment = socket.deserializeAttachment() || {};
        if (attachment.user && String(attachment.user.id) === id) socket.send(message);
      } catch (error) {}
    }
  }

  sendToUsers(userIds, payload) {
    const ids = new Set((userIds || []).map(id => String(id)));
    if (!ids.size) return;
    const message = JSON.stringify(payload);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        const attachment = socket.deserializeAttachment() || {};
        if (attachment.user && ids.has(String(attachment.user.id))) socket.send(message);
      } catch (error) {}
    }
  }

  refreshFriendProfiles(social, user) {
    const profile = profileOf(user);
    Object.keys(social.friendships).forEach(ownerId => {
      social.friendships[ownerId] = social.friendships[ownerId].map(item => {
        if (item.id !== profile.id) return item;
        const bio = profile.bio === undefined ? item.bio : profile.bio;
        if (item.name === profile.name && item.avatar === profile.avatar && item.bio === (bio || '')) return item;
        return { ...item, name: profile.name, avatar: profile.avatar, bio: bio || '' };
      });
    });
    Object.keys(social.requests).forEach(ownerId => {
      social.requests[ownerId] = social.requests[ownerId].map(item => {
        if (item.from.id !== profile.id) return item;
        const bio = profile.bio === undefined ? item.from.bio : profile.bio;
        if (item.from.name === profile.name && item.from.avatar === profile.avatar && item.from.bio === (bio || '')) return item;
        return {
          ...item,
          from: { ...item.from, name: profile.name, avatar: profile.avatar, bio: bio || '' }
        };
      });
    });
    return social;
  }

  async friendRequest(ws, user, attachment, data) {
    const now = Date.now();
    if (now - Number(attachment.lastFriendAt || 0) < FRIEND_REQUEST_COOLDOWN_MS) {
      this.sendSocket(ws, { type: 'friend-error', message: 'Please wait a moment before sending another friend request.' });
      return;
    }
    const online = this.onlineUsers();
    const requestedId = cleanId(data.targetId);
    let target = requestedId ? online.get(requestedId) || await this.findDirectoryUser(requestedId) : null;
    if (!target && data.targetName) target = await this.findDirectoryUser(data.targetName);
    if (!target) {
      this.sendSocket(ws, {
        type: 'friend-error',
        message: 'That username is not in chat yet. Ask them to open chat once, then try again.'
      });
      return;
    }
    if (target.id === user.id) {
      this.sendSocket(ws, { type: 'friend-error', message: 'You cannot add yourself as a friend.' });
      return;
    }
    if (nameKey(target.name) === nameKey(user.name)) {
      this.sendSocket(ws, { type: 'friend-error', message: 'Usernames must be unique. One of you needs to choose a different name first.' });
      return;
    }
    const social = await this.readSocial();
    if (isFriend(social, user.id, target.id)) {
      this.sendSocket(ws, { type: 'friend-error', message: 'You are already friends with ' + target.name + '.' });
      return;
    }
    if ((social.requests[user.id] || []).some(item => item.from.id === target.id)) {
      this.sendSocket(ws, { type: 'friend-error', message: target.name + ' already sent you a friend request. Accept it from your requests.' });
      return;
    }
    if ((social.requests[target.id] || []).some(item => item.from.id === user.id)) {
      this.sendSocket(ws, { type: 'friend-error', message: 'You already sent ' + target.name + ' a friend request.' });
      return;
    }
    if ((social.friendships[user.id] || []).length >= MAX_FRIENDS || (social.friendships[target.id] || []).length >= MAX_FRIENDS) {
      this.sendSocket(ws, { type: 'friend-error', message: 'That friend list is full. Remove someone before adding another friend.' });
      return;
    }
    const incoming = social.requests[target.id] || [];
    if (incoming.length >= MAX_FRIEND_REQUESTS) {
      this.sendSocket(ws, { type: 'friend-error', message: 'That member has too many pending requests right now.' });
      return;
    }
    social.requests[target.id] = [{ from: profileOf(user), at: now }, ...incoming];
    try { await this.ctx.storage.put('social', social); } catch (error) {}
    attachment.lastFriendAt = now;
    ws.serializeAttachment(attachment);
    const targetSocial = this.socialFor(target.id, social, online);
    this.sendToUser(target.id, {
      type: 'friend-request',
      request: profileOf(user),
      friends: targetSocial.friends,
      requests: targetSocial.requests
    });
    await this.addNotification(target.id, {
      type: 'friend-request',
      actor: profileOf(user),
      text: 'sent you a friend request.'
    }).catch(() => {});
    this.sendSocket(ws, { type: 'friend-request-sent', target: profileOf(target) });
  }

  async acceptFriend(ws, user, data) {
    const requesterId = cleanId(data.requesterId);
    if (!requesterId || requesterId === user.id) {
      this.sendSocket(ws, { type: 'friend-error', message: 'That friend request is not available.' });
      return;
    }
    const social = await this.readSocial();
    const incoming = social.requests[user.id] || [];
    const request = incoming.find(item => item.from.id === requesterId);
    if (!request) {
      this.sendSocket(ws, { type: 'friend-error', message: 'That friend request is no longer available.' });
      return;
    }
    if ((social.friendships[user.id] || []).length >= MAX_FRIENDS || (social.friendships[requesterId] || []).length >= MAX_FRIENDS) {
      this.sendSocket(ws, { type: 'friend-error', message: 'One of these friend lists is full. Remove someone before accepting.' });
      return;
    }
    const online = this.onlineUsers();
    const requester = request.from;
    social.requests[user.id] = incoming.filter(item => item.from.id !== requesterId);
    addFriend(social, user.id, requester);
    addFriend(social, requesterId, profileOf(user));
    try { await this.ctx.storage.put('social', social); } catch (error) {}
    const mine = this.socialFor(user.id, social, online);
    const theirs = this.socialFor(requesterId, social, online);
    this.sendToUser(user.id, { type: 'social', friends: mine.friends, requests: mine.requests });
    this.sendToUser(requesterId, { type: 'social', friends: theirs.friends, requests: theirs.requests });
    this.sendToUser(requesterId, { type: 'friend-accepted', friend: profileOf(user) });
  }

  async declineFriend(ws, user, data) {
    const requesterId = cleanId(data.requesterId);
    const social = await this.readSocial();
    const incoming = social.requests[user.id] || [];
    if (!requesterId || !incoming.some(item => item.from.id === requesterId)) {
      this.sendSocket(ws, { type: 'friend-error', message: 'That friend request is no longer available.' });
      return;
    }
    social.requests[user.id] = incoming.filter(item => item.from.id !== requesterId);
    try { await this.ctx.storage.put('social', social); } catch (error) {}
    const mine = this.socialFor(user.id, social, this.onlineUsers());
    this.sendSocket(ws, { type: 'social', friends: mine.friends, requests: mine.requests });
    this.sendToUser(requesterId, { type: 'friend-declined', friend: profileOf(user) });
  }

  async directMessage(ws, user, attachment, data) {
    const to = cleanId(data.to);
    if (!to || to === user.id) {
      this.sendSocket(ws, { type: 'dm-error', clientId: cleanClientId(data.clientId), message: 'Choose a friend to message.' });
      return;
    }
    const social = await this.readSocial();
    if (!isFriend(social, user.id, to)) {
      this.sendSocket(ws, { type: 'dm-error', clientId: cleanClientId(data.clientId), message: 'You can only message friends.' });
      return;
    }
    const now = Date.now();
    if (now - Number(attachment.lastDmAt || 0) < DM_COOLDOWN_MS) {
      this.sendSocket(ws, { type: 'dm-error', clientId: cleanClientId(data.clientId), message: 'Please wait a moment before sending another message.' });
      return;
    }
    const text = String(data.text == null ? '' : data.text)
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_MESSAGE_LENGTH);
    if (!text) return;
    const clientId = cleanClientId(data.clientId);
    if (hasBlockedLanguage(text)) {
      this.sendSocket(ws, { type: 'dm-error', clientId, message: 'That message contains language that is not allowed here.' });
      return;
    }
    attachment.lastDmAt = now;
    ws.serializeAttachment(attachment);
    const messages = await this.readDm(user.id, to);
    const entry = {
      id: crypto.randomUUID(),
      from: {
        id: String(user.id),
        name: cleanName(user.name),
        avatar: cleanAvatar(user.avatar),
        bio: cleanBio(user.bio)
      },
      to,
      text,
      at: now
    };
    const replyId = String(data.replyTo || '');
    const original = replyId ? messages.find(item => item.id === replyId) : null;
    if (original && original.from) {
      entry.replyTo = {
        id: original.id,
        user: { id: original.from.id, name: original.from.name },
        text: String(original.text || '').slice(0, 160)
      };
    }
    if (clientId) entry.clientId = clientId;
    messages.push(entry);
    try { await this.ctx.storage.put(dmKey(user.id, to), messages.slice(-MAX_DM_HISTORY)); } catch (error) {}
    this.sendToUsers([user.id, to], { type: 'dm', message: entry });
    await this.addNotification(to, {
      type: 'dm',
      actor: profileOf(user),
      text,
      messageId: entry.id,
      friendId: String(user.id)
    }).catch(() => {});
  }

  async directHistory(ws, user, data) {
    const friendId = cleanId(data.friendId);
    const social = await this.readSocial();
    if (!friendId || !isFriend(social, user.id, friendId)) {
      this.sendSocket(ws, { type: 'dm-error', message: 'You can only read conversations with friends.' });
      return;
    }
    const messages = await this.readDm(user.id, friendId);
    this.sendSocket(ws, { type: 'dm-history', friendId, messages });
  }

  async fetch(request) {
    let user = null;
    try {
      user = JSON.parse(decodeURIComponent(request.headers.get('x-chat-user') || ''));
    } catch (error) {}
    if (!user || !user.id || !user.name) {
      return new Response('Unauthorized.', { status: 401 });
    }
    user = { id: String(user.id), name: cleanName(user.name), avatar: cleanAvatar(user.avatar) };

    const pointsAction = request.headers.get('x-points-action');
    if (pointsAction) {
      return this.handlePoints(request, user, request.headers.get('x-points-admin') === '1', pointsAction);
    }

    if (request.headers.get('x-chat-admin-delete') === '1') {
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      let body = {};
      try { body = await request.json(); } catch (error) {}
      try {
        const result = await this.adminDeleteMessage(user.id, body.messageId, body.peer);
        return json(result, result.ok ? 200 : 404);
      } catch (error) {
        return json({ error: 'Could not delete that message.' }, 500);
      }
    }

    if (request.headers.get('x-chat-admin-purge') === '1') {
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      let body = {};
      try { body = await request.json(); } catch (error) {}
      const target = cleanId(body.userId);
      if (!target || target === user.id) return json({ error: 'Choose another account.' }, 400);
      try {
        return json(await this.purgeUser(target));
      } catch (error) {
        if (error && error.code === 'PROTECTED_ACCOUNT') return json({ error: error.message }, 400);
        return json({ error: 'Could not remove that account\u2019s chat data.' }, 500);
      }
    }

    if (request.headers.get('x-chat-purge') === '1') {
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      try {
        return json(await this.purgeUser(user.id));
      } catch (error) {
        if (error && error.code === 'PROTECTED_ACCOUNT') return json({ error: error.message }, 400);
        return json({ error: 'Could not remove chat messages.' }, 500);
      }
    }

    if (request.headers.get('x-chat-register') === '1') {
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      try {
        const profile = await this.rememberDirectoryUser(user);
        return json({ ok: true, profile });
      } catch (error) {
        return json({ error: 'Could not update the chat directory.' }, 500);
      }
    }

    if (request.headers.get('x-chat-notifications') === '1') {
      if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
      return json({ notifications: await this.readNotifications(user.id) });
    }

    if (request.headers.get('x-chat-notifications-read') === '1') {
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      return json({ notifications: await this.markNotificationsRead(user.id) });
    }

    if (!isWebSocketUpgrade(request)) {
      if (request.method !== 'GET' || request.headers.get('x-chat-read') !== '1') {
        return new Response('Expected a WebSocket upgrade.', { status: 426 });
      }
      const state = await this.readState();
      const social = await this.readSocial();
      const dmFriend = cleanId(request.headers.get('x-chat-dm') || '');
      if (dmFriend) {
        if (!isFriend(social, user.id, dmFriend)) return json({ error: 'You can only read conversations with friends.' }, 403);
        return json({ friendId: dmFriend, messages: await this.readDm(user.id, dmFriend) });
      }
      const online = this.onlineUsers();
      return json({
        messages: state.history,
        members: state.members,
        notifications: await this.readNotifications(user.id),
        ...this.socialFor(user.id, social, online)
      });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ user, lastSentAt: 0 });

    await this.rememberDirectoryUser(user);
    const state = await this.readState();
    let social = await this.readSocial();
    social = this.refreshFriendProfiles(social, user);
    const notifications = await this.readNotifications(user.id);
    let members = rememberMember(state.members, user, Date.now());
    try { await this.ctx.storage.put('members', members); } catch (error) {}
    try { await this.ctx.storage.put('social', social); } catch (error) {}
    const online = this.onlineUsers();
    try {
      server.send(JSON.stringify({
        type: 'history',
        messages: state.history,
        members: members,
        notifications: notifications,
        ...this.socialFor(user.id, social, online)
      }));
    } catch (error) {}
    this.broadcastPresence();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    if (typeof message !== 'string') return;
    let data;
    try { data = JSON.parse(message); } catch (error) { return; }
    if (!data || typeof data !== 'object') return;
    if (data.type === 'ping') {
      try { ws.send(JSON.stringify({ type: 'pong', at: Date.now() })); } catch (error) {}
      return;
    }

    const attachment = ws.deserializeAttachment() || {};
    const user = attachment.user;
    if (!user || !user.id) {
      try { ws.close(1008, 'Sign in required.'); } catch (error) {}
      return;
    }

    if (data.type === 'profile') {
      const now = Date.now();
      if (now - Number(attachment.lastProfileAt || 0) < 1000) return;
      const nextUser = {
        id: String(user.id),
        name: cleanName(user.name),
        avatar: cleanAvatar(data.avatar)
      };
      if (data.bio !== undefined) nextUser.bio = cleanBio(data.bio);
      const saved = await this.rememberDirectoryUser(nextUser);
      attachment.user = saved || nextUser;
      attachment.lastProfileAt = now;
      ws.serializeAttachment(attachment);
      const state = await this.readState();
      const members = rememberMember(state.members, attachment.user, now);
      try { await this.ctx.storage.put('members', members); } catch (error) {}
      let social = await this.readSocial();
      social = this.refreshFriendProfiles(social, attachment.user);
      try { await this.ctx.storage.put('social', social); } catch (error) {}
      this.broadcast({ type: 'member', member: attachment.user });
      this.broadcastPresence();
      return;
    }

    if (data.type === 'friend-request') {
      await this.friendRequest(ws, user, attachment, data);
      return;
    }

    if (data.type === 'friend-accept') {
      await this.acceptFriend(ws, user, data);
      return;
    }

    if (data.type === 'friend-decline') {
      await this.declineFriend(ws, user, data);
      return;
    }

    if (data.type === 'dm') {
      await this.directMessage(ws, user, attachment, data);
      return;
    }

    if (data.type === 'dm-history') {
      await this.directHistory(ws, user, data);
      return;
    }

    if (data.type !== 'message') return;
    const now = Date.now();
    const clientId = cleanClientId(data.clientId);
    if (now - Number(attachment.lastSentAt || 0) < MESSAGE_COOLDOWN_MS) {
      try { ws.send(JSON.stringify({ type: 'message-error', clientId: clientId, message: 'Please wait a moment before sending another message.' })); } catch (error) {}
      return;
    }
    const text = String(data.text == null ? '' : data.text)
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_MESSAGE_LENGTH);
    if (!text) return;
    if (hasBlockedLanguage(text)) {
      try {
        ws.send(JSON.stringify({
          type: 'message-error',
          clientId: clientId,
          message: 'That message contains language that is not allowed here.'
        }));
      } catch (error) {}
      return;
    }

    attachment.lastSentAt = now;
    ws.serializeAttachment(attachment);

    const state = await this.readState();
    const authorMember = state.members.find(item => String(item.id) === String(attachment.user.id));
    const authorAvatar = cleanAvatar(attachment.user.avatar) || cleanAvatar(authorMember && authorMember.avatar);
    const entry = {
      id: crypto.randomUUID(),
      user: {
        id: String(attachment.user.id),
        name: cleanName(attachment.user.name),
        avatar: authorAvatar,
        bio: cleanBio(attachment.user.bio)
      },
      text,
      at: now
    };
    const mentions = await this.resolveMentions(text, attachment.user);
    if (mentions.length) entry.mentions = mentions;
    const replyId = String(data.replyTo || '');
    const original = replyId ? state.history.find(item => item.id === replyId) : null;
    if (original && original.user) {
      entry.replyTo = {
        id: original.id,
        user: { id: original.user.id, name: original.user.name },
        text: String(original.text || '').slice(0, 160)
      };
    }
    if (clientId) entry.clientId = clientId;
    const history = state.history.concat(entry).slice(-MAX_HISTORY);
    const members = rememberMember(state.members, {
      id: entry.user.id,
      name: entry.user.name,
      avatar: entry.user.avatar
    }, now);
    try { await this.ctx.storage.put('history', history); } catch (error) {}
    try { await this.ctx.storage.put('members', members); } catch (error) {}
    this.broadcast({ type: 'message', message: entry });

    const notified = new Set();
    if (entry.replyTo && entry.replyTo.user.id !== entry.user.id) {
      try {
        await this.addNotification(entry.replyTo.user.id, {
          type: 'reply',
          actor: profileOf(entry.user),
          text: entry.text,
          messageId: entry.id
        });
        notified.add(String(entry.replyTo.user.id));
      } catch (error) {}
    }
    for (const mention of mentions) {
      if (String(mention.id) === entry.user.id || notified.has(String(mention.id))) continue;
      try {
        await this.addNotification(mention.id, {
          type: 'mention',
          actor: profileOf(entry.user),
          text: entry.text,
          messageId: entry.id
        });
      } catch (error) {}
    }
  }

  webSocketClose() {
    this.broadcastPresence();
  }

  webSocketError() {
    this.broadcastPresence();
  }

  broadcastPresence() {
    const seen = new Map();
    for (const socket of this.ctx.getWebSockets()) {
      try {
        const attachment = socket.deserializeAttachment() || {};
        if (attachment.user && attachment.user.id) {
          seen.set(String(attachment.user.id), {
            id: String(attachment.user.id),
            name: cleanName(attachment.user.name),
            avatar: cleanAvatar(attachment.user.avatar)
          });
        }
      } catch (error) {}
    }
    this.broadcast({
      type: 'presence',
      online: seen.size,
      members: Array.from(seen.values())
    });
  }

  broadcast(payload) {
    const message = JSON.stringify(payload);
    for (const socket of this.ctx.getWebSockets()) {
      try { socket.send(message); } catch (error) {}
    }
  }
}

const ANDROID_IMAGE_PATH = '/android-x86-4.4-r1/';
const ANDROID_IMAGE_PREFIX = '/api/android-image' + ANDROID_IMAGE_PATH;
const ANDROID_IMAGE_SIZE = 359661568;
const ANDROID_CHUNK_SIZE = 1048576;
// The v86 split image used to live on c.copy.sh/i.copy.sh, which now 404 it. The
// upstream Android-x86 4.4-r1 ISO is range-readable on the Internet Archive and
// v86 supports SSE3, so that build boots in the emulator.
const ANDROID_IMAGE_ORIGINS = [
  'https://archive.org/download/android-x86-4.4-r1/android-x86-4.4-r1.iso',
  'https://ia600802.us.archive.org/31/items/android-x86-4.4-r1/android-x86-4.4-r1.iso'
];

async function fetchAndroidChunk(start, end, attempt) {
  const expectedLength = end - start;
  const lastByte = end - 1;
  const tries = attempt || 0;
  for (const origin of ANDROID_IMAGE_ORIGINS) {
    // Archive nodes occasionally stall on a cold range. Without a timeout the
    // whole chunk request would hang until the browser gave up. The timer is
    // cleared once headers arrive so a slow body is never cut short.
    const controller = new AbortController();
    const stallTimer = setTimeout(function () { controller.abort(); }, 9000);
    let upstream;
    try {
      upstream = await fetch(origin, {
        headers: {
          accept: '*/*',
          range: 'bytes=' + start + '-' + lastByte,
          'user-agent': 'cool-tutoring-hub-android/1.0'
        },
        signal: controller.signal
      });
    } catch (error) {
      clearTimeout(stallTimer);
      continue;
    }
    clearTimeout(stallTimer);
    if (upstream.status !== 206 || !upstream.body) {
      if (upstream.body) {
        try { await upstream.body.cancel(); } catch (error) {}
      }
      continue;
    }
    const contentRange = upstream.headers.get('content-range') || '';
    const declaredLength = Number(upstream.headers.get('content-length') || 0);
    if (declaredLength && declaredLength !== expectedLength) {
      try { await upstream.body.cancel(); } catch (error) {}
      continue;
    }
    if (contentRange && contentRange.indexOf('bytes ' + start + '-' + lastByte + '/') !== 0) {
      try { await upstream.body.cancel(); } catch (error) {}
      continue;
    }
    return { upstream, source: origin };
  }
  if (tries < 1) return fetchAndroidChunk(start, end, tries + 1);
  return null;
}

/* ---------- Archived ROM library ---------- */
// EmulatorJS fetches the ROM from this origin, so the archive's missing CORS
// headers never matter and repeat loads of the same game come from the edge.
const ROM_ARCHIVE_ID = 'ultimate-rom-collection';
const ROM_PROXY_PREFIX = '/api/rom/';
const ROM_ARCHIVE_HOSTS = [
  'https://archive.org/download/' + ROM_ARCHIVE_ID + '/',
  'https://ia801900.us.archive.org/2/items/' + ROM_ARCHIVE_ID + '/'
];
const ROM_CACHE_LIMIT = 96 * 1024 * 1024;
const ROM_EXTENSION = /\.(zip|7z|nes|fds|sfc|smc|gb|gbc|gba|nds|n64|z64|iso|chd|pbp|md|gen|smd|sms|gg|32x|a26|a52|a78|j64|lnx|pce|ngp|ngc|ws|wsc|col|d64|adf|prg|crt|tap|d71|d81)$/i;

async function handleRomRequest(request, env, ctx) {
  if (!chatOriginAllowed(request, pathname)) return json({ error: 'Origin not allowed.' }, 403);
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Method not allowed.' }, 405);

  const raw = new URL(request.url).pathname.slice(ROM_PROXY_PREFIX.length);
  if (!raw) return json({ error: 'Missing ROM path.' }, 400);

  let relative;
  try {
    relative = decodeURIComponent(raw);
  } catch (error) {
    return json({ error: 'Malformed ROM path.' }, 400);
  }
  if (!ROM_EXTENSION.test(relative)) return json({ error: 'Unsupported ROM type.' }, 415);
  const parts = relative.split('/');
  if (!parts.length || parts.some(function (part) { return !part || part === '.' || part === '..'; })) {
    return json({ error: 'Malformed ROM path.' }, 400);
  }

  const upstreamPath = parts.map(function (part) { return encodeURIComponent(part); }).join('/');
  const range = request.headers.get('Range');
  const cacheKey = new Request(new URL(request.url).toString(), { method: 'GET' });
  let cache = null;
  try { cache = caches.default; } catch (error) {}

  if (cache && !range) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) return hit;
    } catch (error) {}
  }

  let upstream = null;
  let source = '';
  for (const host of ROM_ARCHIVE_HOSTS) {
    try {
      const headers = { accept: '*/*', 'user-agent': 'cool-tutoring-hub-emulator/1.0' };
      if (range) headers.range = range;
      const candidate = await fetch(host + upstreamPath, { headers: headers });
      if (candidate.status === 200 || candidate.status === 206) {
        upstream = candidate;
        source = host;
        break;
      }
      if (candidate.body) { try { await candidate.body.cancel(); } catch (error) {} }
    } catch (error) {}
  }
  if (!upstream) return json({ error: 'That ROM is not available from the archive.' }, 502);

  const headers = new Headers({
    'content-type': upstream.headers.get('content-type') || 'application/octet-stream',
    'cache-control': 'public, max-age=31536000, immutable',
    'access-control-allow-origin': '*',
    'accept-ranges': 'bytes',
    'x-content-type-options': 'nosniff',
    'x-rom-source': new URL(source).hostname
  });
  ['content-length', 'content-range'].forEach(function (name) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  });

  const response = new Response(request.method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers });
  const size = Number(upstream.headers.get('content-length') || 0);
  if (cache && ctx && ctx.waitUntil && !range && upstream.status === 200 && size && size <= ROM_CACHE_LIMIT) {
    ctx.waitUntil(cache.put(cacheKey, response.clone()).catch(function () {}));
  }
  return response;
}

// A share link lets one account stay signed in on several domains at once.
// The Worker is the only place that refreshes the Supabase session, so the
// rotating refresh token never gets used twice; every domain asks here for the
// current access token instead of refreshing on its own.
const SESSION_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SESSION_SHARE_IDLE = 30 * 24 * 60 * 60 * 1000;

function sessionHandoffCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  let code = '';
  for (let i = 0; i < bytes.length; i += 1) code += SESSION_CODE_ALPHABET[bytes[i] % SESSION_CODE_ALPHABET.length];
  return code.slice(0, 4) + '-' + code.slice(4, 8) + '-' + code.slice(8, 12);
}

export class SessionHandoff {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async refresh(record) {
    const supabaseUrl = String(this.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, '');
    const anonKey = String(this.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY);
    let response;
    try {
      response = await fetch(supabaseUrl + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: { apikey: anonKey, 'content-type': 'application/json' },
        body: JSON.stringify({ refresh_token: record.refresh_token })
      });
    } catch (error) {
      return null;
    }
    if (!response.ok) return null;
    let data = null;
    try { data = await response.json(); } catch (error) { return null; }
    if (!data || !data.access_token || !data.refresh_token) return null;
    const expiresAt = Number(data.expires_at) || Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600);
    return { refresh_token: data.refresh_token, access_token: data.access_token, expires_at: expiresAt, at: Date.now() };
  }

  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
    let body = {};
    try { body = await request.json(); } catch (error) {}
    const code = String(body.code || '').toUpperCase();
    const key = 'share:' + code;

    if (pathname === '/share-put') {
      const refresh = String(body.refresh_token || '');
      const access = String(body.access_token || '');
      const expires = Number(body.expires_at) || 0;
      if (!code || !refresh || refresh.length > 4000 || !access || access.length > 8000) {
        return json({ error: 'Bad request.' }, 400);
      }
      try {
        const stored = await this.state.storage.list({ prefix: 'share:' });
        for (const [name, value] of stored) {
          if (!value || !value.at || Date.now() - value.at > SESSION_SHARE_IDLE) await this.state.storage.delete(name);
        }
      } catch (error) {}
      await this.state.storage.put(key, { refresh_token: refresh, access_token: access, expires_at: expires, at: Date.now() });
      return json({ ok: true });
    }

    if (pathname === '/share-get') {
      const record = await this.state.storage.get(key);
      if (!record) return json({ error: 'That share link is no longer valid. Create a new one.' }, 404);
      if (!record.expires_at || record.expires_at - 120 < Math.floor(Date.now() / 1000)) {
        const fresh = await this.refresh(record);
        if (!fresh) {
          await this.state.storage.delete(key);
          return json({ error: 'That shared sign-in has expired. Sign in again and share it.' }, 401);
        }
        await this.state.storage.put(key, fresh);
        return json({ access_token: fresh.access_token, refresh_token: fresh.refresh_token, expires_at: fresh.expires_at });
      }
      return json({ access_token: record.access_token, refresh_token: record.refresh_token, expires_at: record.expires_at });
    }

    if (pathname === '/share-drop') {
      await this.state.storage.delete(key);
      return json({ ok: true });
    }

    return json({ error: 'Not found.' }, 404);
  }
}

// Chat data lives in one Durable Object. Another deployment of this Worker can
// read that same room when its page points at this host with
// <meta name="chat-host">. Those requests come from another origin, so the chat
// routes accept any https origin. Each one still needs a sign-in token, and no
// other site can read a token it did not create.
const CHAT_API_ROOT = '/api/chat';

function isChatPath(pathname) {
  return pathname === CHAT_API_ROOT || pathname.startsWith(CHAT_API_ROOT + '/');
}

// Token balances are stored in the same room, so these routes follow it too.
function isSharedApiPath(pathname) {
  return isChatPath(pathname) || pathname === '/api/points' || pathname.startsWith('/api/points/');
}

function chatOriginAllowed(request, pathname) {
  if (sameOrigin(request)) return true;
  if (!isSharedApiPath(pathname)) return false;
  const origin = request.headers.get('Origin');
  if (!origin) return false;
  try {
    const url = new URL(origin);
    if (url.protocol === 'https:') return true;
    return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  } catch (error) {
    return false;
  }
}

function chatCorsHeaders() {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-max-age': '600'
  };
}

function withChatCors(response) {
  const headers = new Headers(response.headers);
  const extra = chatCorsHeaders();
  Object.keys(extra).forEach(key => headers.set(key, extra[key]));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function mainFetch(request, env, ctx) {

    const { pathname } = new URL(request.url);
    if (isSharedApiPath(pathname) && request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: chatCorsHeaders() });
    }

    if (pathname.startsWith(ROM_PROXY_PREFIX)) {
      return handleRomRequest(request, env, ctx);
    }

    if (pathname.startsWith(ANDROID_IMAGE_PREFIX)) {
      if (!chatOriginAllowed(request, pathname)) return json({ error: 'Origin not allowed.' }, 403);
      if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
      const part = pathname.slice(ANDROID_IMAGE_PREFIX.length);
      const match = /^(\d+)-(\d+)\.iso$/.exec(part);
      if (!match) return json({ error: 'Image chunk not found.' }, 404);
      const start = Number(match[1]);
      const end = Number(match[2]);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start ||
          end > ANDROID_IMAGE_SIZE || end - start > ANDROID_CHUNK_SIZE) {
        return json({ error: 'Image chunk not found.' }, 404);
      }

      const cacheKey = new Request(new URL(pathname, request.url).toString(), { method: 'GET' });
      let cache = null;
      try { cache = caches.default; } catch (error) {}
      if (cache) {
        try {
          const hit = await cache.match(cacheKey);
          if (hit) return hit;
        } catch (error) {}
      }

      const chunk = await fetchAndroidChunk(start, end);
      if (!chunk) return json({ error: 'The Android image and its mirror are unavailable.' }, 502);
      const upstream = chunk.upstream;

      const headers = new Headers({
        'content-type': 'application/octet-stream',
        'cache-control': 'public, max-age=31536000, immutable',
        'access-control-allow-origin': '*',
        'x-content-type-options': 'nosniff',
        'x-android-image-source': new URL(chunk.source).hostname
      });
      headers.set('content-length', String(end - start));
      const response = new Response(upstream.body, { status: 200, headers });
      if (cache && ctx && ctx.waitUntil) {
        ctx.waitUntil(cache.put(cacheKey, response.clone()).catch(function () {}));
      }
      return response;
    }

    if (pathname === '/api/session/share') {
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      if (!chatOriginAllowed(request, pathname)) return json({ error: 'Origin not allowed.' }, 403);
      if (!env.SESSION_HANDOFF) return json({ error: 'Sharing a sign-in is not configured.' }, 503);
      const user = await verifySupabaseUser(request, env);
      if (!user) return json({ error: 'Sign in with an online account first.' }, 401);
      let body = {};
      try { body = await request.json(); } catch (error) {}
      const refresh = String(body.refresh_token || '');
      const access = String(body.access_token || '');
      if (!refresh || refresh.length < 10 || refresh.length > 4000 || !access || access.length > 8000) {
        return json({ error: 'That session cannot be shared.' }, 400);
      }
      const code = sessionHandoffCode();
      const stub = env.SESSION_HANDOFF.get(env.SESSION_HANDOFF.idFromName('global'));
      const stored = await stub.fetch('https://session-handoff/share-put', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: code, access_token: access, refresh_token: refresh, expires_at: Number(body.expires_at) || 0 })
      });
      if (!stored.ok) return json({ error: 'Could not create a share link.' }, 502);
      return json({ code: code });
    }

    if (pathname === '/api/session/open') {
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      if (!chatOriginAllowed(request, pathname)) return json({ error: 'Origin not allowed.' }, 403);
      if (!env.SESSION_HANDOFF) return json({ error: 'Sharing a sign-in is not configured.' }, 503);
      let body = {};
      try { body = await request.json(); } catch (error) {}
      const code = String(body.code || '').toUpperCase();
      if (!/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code)) {
        return json({ error: 'That share link is not valid.' }, 400);
      }
      const stub = env.SESSION_HANDOFF.get(env.SESSION_HANDOFF.idFromName('global'));
      const opened = await stub.fetch('https://session-handoff/share-get', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: code })
      });
      let payload = null;
      try { payload = await opened.json(); } catch (error) {}
      if (!opened.ok || !payload || !payload.access_token) {
        return json({ error: (payload && payload.error) || 'That share link is not valid any more.' }, opened.status === 200 ? 502 : opened.status);
      }
      return json({ access_token: payload.access_token, refresh_token: payload.refresh_token, expires_at: payload.expires_at });
    }

    if (pathname === '/api/session/close') {
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      if (!chatOriginAllowed(request, pathname)) return json({ error: 'Origin not allowed.' }, 403);
      if (!env.SESSION_HANDOFF) return json({ error: 'Sharing a sign-in is not configured.' }, 503);
      let body = {};
      try { body = await request.json(); } catch (error) {}
      const stub = env.SESSION_HANDOFF.get(env.SESSION_HANDOFF.idFromName('global'));
      await stub.fetch('https://session-handoff/share-drop', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: String(body.code || '') })
      });
      return json({ ok: true });
    }

    if (pathname === '/api/chat/health') {
      return json({ ok: true, service: 'global-chat' });
    }

    if (pathname === '/api/admin/status') {
      if (!chatOriginAllowed(request, pathname)) return json({ error: 'Origin not allowed.' }, 403);
      if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
      const user = await verifySupabaseUser(request, env);
      if (!user) return json({ error: 'Sign in with an online account.' }, 401);
      return json({ owner: await isSiteAdmin(request, env) });
    }

    if (pathname === '/api/points') {
      if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
      return forwardPoints(request, env, 'summary', false);
    }

    if (pathname === '/api/points/claim') {
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      return forwardPoints(request, env, 'claim', false);
    }

    if (pathname === '/api/points/pay') {
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      return forwardPoints(request, env, 'pay', false);
    }

    if (pathname === '/api/points/admin') {
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      return forwardPoints(request, env, 'admin', true);
    }

    if (pathname === '/api/chat/admin/delete-message') {
      if (!chatOriginAllowed(request, pathname)) return json({ error: 'Origin not allowed.' }, 403);
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      if (!env.CHAT_ROOM) return json({ error: 'Chat is not available.' }, 503);
      const user = await verifySupabaseUser(request, env);
      if (!user) return json({ error: 'Sign in with an online account.' }, 401);
      if (!(await isSiteAdmin(request, env))) return json({ error: 'Owner access required.' }, 403);
      let body = {};
      try { body = await request.clone().json(); } catch (error) {}
      if (!cleanId(body.messageId)) return json({ error: 'Message not found.' }, 400);
      const id = env.CHAT_ROOM.idFromName('global');
      const room = env.CHAT_ROOM.get(id);
      const headers = chatHeaders(request);
      headers.set('x-chat-user', encodeURIComponent(JSON.stringify(user)));
      headers.set('x-chat-admin-delete', '1');
      return room.fetch(new Request(request, { headers }));
    }

    if (pathname === '/api/chat/admin/purge-user') {
      if (!chatOriginAllowed(request, pathname)) return json({ error: 'Origin not allowed.' }, 403);
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      if (!env.CHAT_ROOM) return json({ error: 'Chat is not available.' }, 503);
      const user = await verifySupabaseUser(request, env);
      if (!user) return json({ error: 'Sign in with an online account.' }, 401);
      if (!(await isSiteAdmin(request, env))) return json({ error: 'Owner access required.' }, 403);
      let body = {};
      try { body = await request.clone().json(); } catch (error) {}
      const target = cleanId(body.userId);
      if (!target || target === user.id) return json({ error: 'Choose another account.' }, 400);
      const id = env.CHAT_ROOM.idFromName('global');
      const room = env.CHAT_ROOM.get(id);
      const headers = chatHeaders(request);
      headers.set('x-chat-user', encodeURIComponent(JSON.stringify(user)));
      headers.set('x-chat-admin-purge', '1');
      return room.fetch(new Request(request, { headers }));
    }

    if (pathname === '/api/chat/history') {
      if (!chatOriginAllowed(request, pathname)) return json({ error: 'Origin not allowed.' }, 403);
      if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
      if (!env.CHAT_ROOM) return json({ error: 'Chat is not available.' }, 503);
      const user = await verifySupabaseUser(request, env);
      if (!user) return json({ error: 'Sign in with an online account to use chat.' }, 401);
      const id = env.CHAT_ROOM.idFromName('global');
      const room = env.CHAT_ROOM.get(id);
      const headers = chatHeaders(request);
      headers.set('x-chat-user', encodeURIComponent(JSON.stringify(user)));
      headers.set('x-chat-read', '1');
      return room.fetch(new Request(request, { headers }));
    }

    if (pathname === '/api/chat/dm-history') {
      if (!chatOriginAllowed(request, pathname)) return json({ error: 'Origin not allowed.' }, 403);
      if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
      if (!env.CHAT_ROOM) return json({ error: 'Chat is not available.' }, 503);
      const user = await verifySupabaseUser(request, env);
      if (!user) return json({ error: 'Sign in with an online account to use chat.' }, 401);
      const friend = cleanId(new URL(request.url).searchParams.get('friend'));
      if (!friend) return json({ error: 'Choose a friend.' }, 400);
      const id = env.CHAT_ROOM.idFromName('global');
      const room = env.CHAT_ROOM.get(id);
      const headers = chatHeaders(request);
      headers.set('x-chat-user', encodeURIComponent(JSON.stringify(user)));
      headers.set('x-chat-read', '1');
      headers.set('x-chat-dm', friend);
      return room.fetch(new Request(request, { headers }));
    }

    if (pathname === '/api/chat/register') {
      if (!chatOriginAllowed(request, pathname)) return json({ error: 'Origin not allowed.' }, 403);
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      if (!env.CHAT_ROOM) return json({ error: 'Chat is not available.' }, 503);
      const user = await verifySupabaseUser(request, env);
      if (!user) return json({ error: 'Sign in with an online account to use chat.' }, 401);
      const id = env.CHAT_ROOM.idFromName('global');
      const room = env.CHAT_ROOM.get(id);
      const headers = chatHeaders(request);
      headers.set('x-chat-user', encodeURIComponent(JSON.stringify(user)));
      headers.set('x-chat-register', '1');
      try {
        return await room.fetch(new Request(request, { headers }));
      } catch (error) {
        return json({ error: 'Could not update the chat directory.' }, 500);
      }
    }

    if (pathname === '/api/chat/notifications') {
      if (!chatOriginAllowed(request, pathname)) return json({ error: 'Origin not allowed.' }, 403);
      if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
      if (!env.CHAT_ROOM) return json({ error: 'Chat is not available.' }, 503);
      const user = await verifySupabaseUser(request, env);
      if (!user) return json({ error: 'Sign in with an online account to use chat.' }, 401);
      const id = env.CHAT_ROOM.idFromName('global');
      const room = env.CHAT_ROOM.get(id);
      const headers = chatHeaders(request);
      headers.set('x-chat-user', encodeURIComponent(JSON.stringify(user)));
      headers.set('x-chat-notifications', '1');
      return room.fetch(new Request(request, { headers }));
    }

    if (pathname === '/api/chat/notifications/read') {
      if (!chatOriginAllowed(request, pathname)) return json({ error: 'Origin not allowed.' }, 403);
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      if (!env.CHAT_ROOM) return json({ error: 'Chat is not available.' }, 503);
      const user = await verifySupabaseUser(request, env);
      if (!user) return json({ error: 'Sign in with an online account to use chat.' }, 401);
      const id = env.CHAT_ROOM.idFromName('global');
      const room = env.CHAT_ROOM.get(id);
      const headers = chatHeaders(request);
      headers.set('x-chat-user', encodeURIComponent(JSON.stringify(user)));
      headers.set('x-chat-notifications-read', '1');
      return room.fetch(new Request(request, { headers }));
    }

    if (pathname === '/api/chat/purge') {
      if (!chatOriginAllowed(request, pathname)) return json({ error: 'Origin not allowed.' }, 403);
      if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      if (!env.CHAT_ROOM) return json({ error: 'Chat is not available.' }, 503);
      const user = await verifySupabaseUser(request, env);
      if (!user) return json({ error: 'Sign in with an online account to use chat.' }, 401);
      const id = env.CHAT_ROOM.idFromName('global');
      const room = env.CHAT_ROOM.get(id);
      const headers = chatHeaders(request);
      headers.set('x-chat-user', encodeURIComponent(JSON.stringify(user)));
      headers.set('x-chat-purge', '1');
      try {
        return await room.fetch(new Request(request, { headers }));
      } catch (error) {
        return json({ error: 'Could not remove chat messages.' }, 500);
      }
    }

    if (pathname === '/api/chat') {
      if (!chatOriginAllowed(request, pathname)) return json({ error: 'Origin not allowed.' }, 403);
      if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
      if (!isWebSocketUpgrade(request)) {
        return json({ error: 'WebSocket upgrade required.' }, 426);
      }
      if (!env.CHAT_ROOM) return json({ error: 'Chat is not available.' }, 503);
      const user = await verifySupabaseUser(request, env);
      if (!user) return json({ error: 'Sign in with an online account to use chat.' }, 401);

      const id = env.CHAT_ROOM.idFromName('global');
      const room = env.CHAT_ROOM.get(id);
      const headers = chatHeaders(request);
      headers.set('x-chat-user', encodeURIComponent(JSON.stringify(user)));
      return room.fetch(new Request(request, { headers }));
    }

    if (pathname === '/bare' || pathname.startsWith('/bare/')) {
      return bare.fetch(request, env, ctx);
    }
    if (pathname === '/' || pathname.endsWith('/')) {
      const target = new URL(request.url);
      target.pathname = pathname + 'index.html';
      const index = await env.ASSETS.fetch(new Request(target, request));
      if (index.status !== 404) return index;
    }
    return env.ASSETS.fetch(request);
}

const worker = {
  async fetch(request, env, ctx) {
    const response = await mainFetch(request, env, ctx);
    const { pathname } = new URL(request.url);
    if (!isSharedApiPath(pathname) || response.status === 101 || response.webSocket) return response;
    return withChatCors(response);
  },

  // Daily cron from wrangler.jsonc: keeps the free Supabase project awake.
  async scheduled(event, env) {
    await pingSupabase(env);
  }
};

export default worker;

