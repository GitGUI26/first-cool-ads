/*
 * Account client for Cool Tutoring Hub.
 *
 * The site keeps its own accounts in a Durable Object on the Worker, so this
 * file replaces the old Supabase client. It offers the same small API the
 * account store already uses (auth.signUp, auth.signInWithPassword,
 * auth.getSession, rpc and from('profiles')), but every call goes to
 * /api/auth or /api/profile on this same origin.
 *
 * The session is an opaque token. The browser only stores that token and the
 * public user record; the password never comes back from the server.
 */
(function () {
  'use strict';

  var DEFAULT_STORAGE_KEY = 'cuh_auth_v2';

  function readSession(key) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.access_token || !parsed.user) return null;
      return parsed;
    } catch (error) {
      return null;
    }
  }

  function writeSession(key, session) {
    try {
      if (session) localStorage.setItem(key, JSON.stringify(session));
      else localStorage.removeItem(key);
    } catch (error) {}
  }

  function authError(message, code, status) {
    return { message: message || 'The account server returned an error.', code: code || '', status: status || 0 };
  }

  function sessionFrom(payload) {
    if (!payload || !payload.access_token || !payload.user) return null;
    return {
      access_token: String(payload.access_token),
      refresh_token: String(payload.refresh_token || payload.access_token),
      token_type: 'bearer',
      expires_at: Number(payload.expires_at) || 0,
      user: payload.user
    };
  }

  function create(options) {
    var storageKey = (options && options.storageKey) || DEFAULT_STORAGE_KEY;
    var session = readSession(storageKey);
    var listeners = [];

    function emit(event) {
      listeners.slice().forEach(function (listener) {
        try { listener(event, session); } catch (error) {}
      });
    }

    function setSession(next) {
      session = next || null;
      writeSession(storageKey, session);
      return session;
    }

    function token() {
      return session && session.access_token ? session.access_token : '';
    }

    async function request(path, body) {
      var headers = { 'content-type': 'application/json' };
      if (token()) headers.authorization = 'Bearer ' + token();
      var response;
      try {
        response = await fetch(path, {
          method: 'POST',
          headers: headers,
          body: JSON.stringify(body || {}),
          cache: 'no-store',
          credentials: 'same-origin'
        });
      } catch (error) {
        return { ok: false, status: 0, data: null, error: authError('Could not reach the account server. Check your connection and try again.', 'network_error', 0) };
      }
      var data = null;
      try { data = await response.json(); } catch (error) {}
      if (!response.ok) {
        return {
          ok: false,
          status: response.status,
          data: data,
          error: authError(
            (data && (data.error || data.message)) || 'The account server returned an error.',
            (data && data.code) || '',
            response.status
          )
        };
      }
      return { ok: true, status: response.status, data: data, error: null };
    }

    var auth = {
      async getSession() {
        if (!session) return { data: { session: null }, error: null };
        return { data: { session: session }, error: null };
      },

      async getUser() {
        return { data: { user: session ? session.user : null }, error: null };
      },

      async signUp(input) {
        var meta = input && input.options && input.options.data ? input.options.data : {};
        var result = await request('/api/auth/signup', {
          email: input && input.email,
          password: input && input.password,
          username: meta.username || ''
        });
        if (!result.ok) return { data: { user: null, session: null }, error: result.error };
        var next = sessionFrom(result.data && result.data.session);
        setSession(next);
        emit('SIGNED_IN');
        return { data: { user: session ? session.user : null, session: session }, error: null };
      },

      async signInWithPassword(input) {
        var result = await request('/api/auth/signin', {
          email: input && input.email,
          password: input && input.password
        });
        if (!result.ok) return { data: { user: null, session: null }, error: result.error };
        var next = sessionFrom(result.data && result.data.session);
        setSession(next);
        emit('SIGNED_IN');
        return { data: { user: session ? session.user : null, session: session }, error: null };
      },

      async setSession(input) {
        var next = input && input.access_token ? String(input.access_token) : '';
        if (!next) return { data: { user: null, session: null }, error: authError('That shared sign-in is not valid any more.', '42501', 401) };
        var previous = session;
        session = {
          access_token: next,
          refresh_token: String((input && input.refresh_token) || next),
          token_type: 'bearer',
          expires_at: 0,
          user: previous && previous.user ? previous.user : null
        };
        var result = await request('/api/auth/session', { token: next });
        if (!result.ok || !result.data || !result.data.user) {
          session = previous;
          return { data: { user: null, session: null }, error: result.error || authError('That shared sign-in is not valid any more.', '42501', 401) };
        }
        session.user = result.data.user;
        writeSession(storageKey, session);
        emit('SIGNED_IN');
        return { data: { user: session.user, session: session }, error: null };
      },

      async refreshSession() {
        if (!session) return { data: { session: null }, error: null };
        var result = await request('/api/auth/session', { token: token() });
        if (!result.ok || !result.data || !result.data.user) {
          setSession(null);
          emit('SIGNED_OUT');
          return { data: { session: null }, error: result.error };
        }
        session.user = result.data.user;
        writeSession(storageKey, session);
        return { data: { session: session }, error: null };
      },

      async signOut() {
        if (token()) {
          try { await request('/api/auth/signout', { token: token() }); } catch (error) {}
        }
        setSession(null);
        emit('SIGNED_OUT');
        return { error: null };
      },

      stopAutoRefresh() {},

      onAuthStateChange(callback) {
        if (typeof callback !== 'function') return { data: { subscription: { unsubscribe() {} } } };
        listeners.push(callback);
        return {
          data: {
            subscription: {
              unsubscribe: function () {
                var index = listeners.indexOf(callback);
                if (index !== -1) listeners.splice(index, 1);
              }
            }
          }
        };
      }
    };

    async function rpc(name, params) {
      var result = await request('/api/auth/rpc/' + encodeURIComponent(String(name || '')), params || {});
      if (!result.ok) return { data: null, error: result.error };
      var payload = result.data;
      var value = payload && Object.prototype.hasOwnProperty.call(payload, 'data') ? payload.data : null;
      return { data: value, error: null };
    }

    function profiles() {
      return {
        upsert(payload) {
          return request('/api/profile', {
            data: payload && payload.data && typeof payload.data === 'object' ? payload.data : {}
          }).then(function (result) {
            return result.ok ? { error: null } : { error: result.error };
          });
        },
        select() {
          var builder = {
            eq() {
              return {
                maybeSingle() {
                  var headers = {};
                  if (token()) headers.authorization = 'Bearer ' + token();
                  return fetch('/api/profile', { headers: headers, cache: 'no-store', credentials: 'same-origin' })
                    .then(function (response) {
                      if (!response.ok) return { data: null, error: authError('Could not load your profile.', '', response.status) };
                      return response.json().then(function (data) { return { data: data || null, error: null }; });
                    })
                    .catch(function () {
                      return { data: null, error: authError('Could not reach the account server.', 'network_error', 0) };
                    });
                }
              };
            }
          };
          return builder;
        }
      };
    }

    return {
      auth: auth,
      rpc: rpc,
      from: function (table) {
        if (String(table) !== 'profiles') {
          return {
            upsert: function () { return Promise.resolve({ error: authError('Unknown data table.') }); },
            select: function () { return { eq: function () { return { maybeSingle: function () { return Promise.resolve({ data: null, error: null }); } }; } }; }
          };
        }
        return profiles();
      }
    };
  }

  window.CUHAccountClient = { create: create };
})();
