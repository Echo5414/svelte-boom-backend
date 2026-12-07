import fetch from 'node-fetch';

const STEAM_OPENID_ENDPOINT = 'https://steamcommunity.com/openid/login';
const STEAM_OPENID_NS = 'http://specs.openid.net/auth/2.0';
const STEAM_CLAIMED_ID_REGEX = /^https?:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/;

function getSingleQueryParam(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

function normalizeOrigin(urlString?: string): string | null {
  if (!urlString) return null;
  try {
    return new URL(urlString).origin;
  } catch {
    return null;
  }
}

function isAllowedReturnTo(returnTo: string): boolean {
  try {
    const parsed = new URL(returnTo);
    if (parsed.pathname !== '/auth/steam/callback') {
      return false;
    }

    const allowedOrigins = new Set<string>(
      [
        normalizeOrigin(process.env.FRONTEND_URL),
        'https://nades.app',
        'https://www.nades.app',
      ].filter((origin): origin is string => Boolean(origin))
    );

    if (process.env.NODE_ENV !== 'production') {
      allowedOrigins.add('http://localhost:5173');
      allowedOrigins.add('http://127.0.0.1:5173');
    }

    return allowedOrigins.has(parsed.origin);
  } catch {
    return false;
  }
}

function extractOpenIdParams(ctx: { querystring?: string; query?: Record<string, unknown> }): URLSearchParams {
  if (typeof ctx.querystring === 'string' && ctx.querystring.length > 0) {
    return new URLSearchParams(ctx.querystring);
  }

  const params = new URLSearchParams();
  if (ctx.query) {
    for (const [key, rawValue] of Object.entries(ctx.query)) {
      const value = getSingleQueryParam(rawValue);
      if (value !== undefined) {
        params.set(key, value);
      }
    }
  }
  return params;
}

async function verifySteamOpenIdAssertion(params: URLSearchParams): Promise<string> {
  const mode = params.get('openid.mode');
  const ns = params.get('openid.ns');
  const opEndpoint = params.get('openid.op_endpoint');
  const claimedId = params.get('openid.claimed_id');
  const identity = params.get('openid.identity');
  const returnTo = params.get('openid.return_to');
  const signed = params.get('openid.signed');
  const sig = params.get('openid.sig');

  if (mode !== 'id_res' || ns !== STEAM_OPENID_NS || opEndpoint !== STEAM_OPENID_ENDPOINT) {
    throw new Error('Invalid OpenID response parameters');
  }

  if (!claimedId || !identity || claimedId !== identity) {
    throw new Error('Invalid Steam OpenID identity');
  }

  const match = claimedId.match(STEAM_CLAIMED_ID_REGEX);
  if (!match) {
    throw new Error('Invalid Steam ID format');
  }

  if (!returnTo || !isAllowedReturnTo(returnTo)) {
    throw new Error('Invalid OpenID return_to URL');
  }

  if (!signed || !sig) {
    throw new Error('Missing OpenID signature');
  }

  // Ensure critical fields are covered by Steam's signature
  const signedFields = new Set(signed.split(','));
  for (const requiredField of ['op_endpoint', 'claimed_id', 'identity', 'return_to', 'response_nonce']) {
    if (!signedFields.has(requiredField)) {
      throw new Error(`OpenID signature missing required field: ${requiredField}`);
    }
  }

  const verifyParams = new URLSearchParams();
  for (const [key, value] of params.entries()) {
    if (!key.startsWith('openid.')) continue;
    verifyParams.set(key, value);
  }
  verifyParams.set('openid.mode', 'check_authentication');

  const response = await fetch(STEAM_OPENID_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: verifyParams.toString(),
  });

  if (!response.ok) {
    throw new Error(`Steam OpenID verification request failed (${response.status})`);
  }

  const body = await response.text();
  if (!/^is_valid\s*:\s*true$/m.test(body)) {
    throw new Error('Steam OpenID signature verification failed');
  }

  return match[1];
}

export default {
  async steamCallback(ctx) {
    try {
      // Cryptographically verify the OpenID assertion with Steam
      const openIdParams = extractOpenIdParams(ctx);
      const steamId = await verifySteamOpenIdAssertion(openIdParams);

      // Get Steam profile using the service
      const steamService = strapi.service('api::auth.steam');
      if (!steamService) {
        throw new Error('Steam service not found');
      }

      const steamProfile = await steamService.getProfile(steamId);

      // Find existing user
      let user = await strapi.db.query('plugin::users-permissions.user').findOne({
        where: { steamId: steamProfile.steamId }
      });

      if (!user) {
        // Get authenticated role
        const role = await strapi
          .query('plugin::users-permissions.role')
          .findOne({ where: { type: 'authenticated' } });

        if (!role) {
          throw new Error('Authenticated role not found');
        }

        // Create new user
        user = await strapi.db.query('plugin::users-permissions.user').create({
          data: {
            username: steamProfile.username,
            email: steamProfile.email,
            steamId: steamProfile.steamId,
            avatar: steamProfile.avatar,
            provider: 'steam',
            confirmed: true,
            blocked: false,
            role: role.id
          }
        });
      }

      // Generate JWT
      const jwt = strapi.plugins['users-permissions'].services.jwt.issue({
        id: user.id,
      });

      // Return user data and token
      return ctx.send({
        jwt,
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          steamId: user.steamId,
          avatar: user.avatar,
          provider: user.provider
        }
      });

    } catch (error) {
      console.error('Steam auth error:', error);
      ctx.throw(401, error instanceof Error ? error.message : 'Steam authentication failed');
    }
  },
};
