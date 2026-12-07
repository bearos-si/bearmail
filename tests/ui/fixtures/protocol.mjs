import { createHash } from 'node:crypto';

export const adminOrigin = 'http://127.0.0.1:4380';
export const mailOrigin = 'http://127.0.0.1:4381';
export const testUser = 'ada@example.test';
export const testPassword = 'fixture-password';
export const accountId = 'ada';
export const bearer = 'Bearer fixture-access-token';
export const basic = `Basic ${Buffer.from(`${testUser}:${testPassword}`).toString('base64')}`;

export function sessionFor(origin, capabilityNames, username = testUser) {
    const capabilities = Object.fromEntries(capabilityNames.map((name) => [name, {}]));
    return {
        capabilities,
        accounts: {
            [accountId]: {
                name: username,
                isPersonal: true,
                isReadOnly: false,
                accountCapabilities: capabilities,
            },
        },
        primaryAccounts: Object.fromEntries(capabilityNames.map((name) => [name, accountId])),
        username,
        apiUrl: `${origin}/jmap`,
        uploadUrl: `${origin}/upload/{accountId}`,
        downloadUrl: `${origin}/download/{accountId}/{blobId}/{name}`,
        state: 'fixture-state',
    };
}

export async function interceptServer(page, { origin, handle, oauthRedirectPath }) {
    const calls = [];
    const unexpected = [];
    const oauth = [];
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    let authorizationCode;

    await page.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin) {
            unexpected.push(`External request: ${url.origin}${url.pathname}`);
            return route.abort();
        }

        const json = (body, status = 200) => route.fulfill({ json: body, status });
        const { pathname, searchParams } = url;
        if (pathname.startsWith('/api/discover/') || pathname === '/.well-known/oauth-authorization-server') {
            return json({
                issuer: origin,
                authorization_endpoint: `${origin}/oauth/authorize`,
                registration_endpoint: `${origin}/oauth/register`,
                token_endpoint: `${origin}/oauth/token`,
                code_challenge_methods_supported: ['S256'],
                scopes_supported: ['openid'],
            });
        }
        if (pathname === '/oauth/register') {
            oauth.push(['register', request.postDataJSON()]);
            return json({ client_id: 'fixture-client' }, 201);
        }
        if (pathname === '/oauth/authorize') {
            const redirect = new URL(searchParams.get('redirect_uri'));
            const challenge = searchParams.get('code_challenge');
            if (
                redirect.origin !== origin ||
                redirect.pathname !== oauthRedirectPath ||
                !challenge ||
                searchParams.get('code_challenge_method') !== 'S256' ||
                searchParams.get('client_id') !== 'fixture-client' ||
                !searchParams.has('state')
            ) {
                unexpected.push('Invalid OAuth authorization request');
                return json({ error: 'invalid_request' }, 400);
            }
            oauth.push(['authorize', Object.fromEntries(searchParams)]);
            authorizationCode = { challenge, redirectUri: redirect.href };
            redirect.searchParams.set('code', 'fixture-code');
            redirect.searchParams.set('state', searchParams.get('state'));
            // WebKit rejects synthetic redirect status codes in route.fulfill.
            const destination = redirect.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
            return route.fulfill({
                contentType: 'text/html',
                body: `<!doctype html><meta http-equiv="refresh" content="0; url=${destination}">`,
            });
        }
        if (pathname === '/oauth/token') {
            const token = new URLSearchParams(request.postData());
            const challenge = createHash('sha256')
                .update(token.get('code_verifier') ?? '')
                .digest('base64url');
            if (
                token.get('grant_type') !== 'authorization_code' ||
                token.get('code') !== 'fixture-code' ||
                token.get('client_id') !== 'fixture-client' ||
                token.get('redirect_uri') !== authorizationCode?.redirectUri ||
                challenge !== authorizationCode?.challenge
            ) {
                unexpected.push('Invalid OAuth code exchange');
                return json({ error: 'invalid_grant' }, 400);
            }
            authorizationCode = undefined;
            oauth.push(['token']);
            return json({
                access_token: bearer.slice('Bearer '.length),
                token_type: 'Bearer',
                expires_in: 3600,
            });
        }
        if (pathname === '/jmap' && request.method() === 'POST') {
            const { methodCalls } = request.postDataJSON();
            const responses = {};
            const methodResponses = [];
            for (const [name, args, tag] of methodCalls) {
                calls.push({ name, args });
                const response = await handle.jmap(name, args, responses);
                if (!response) unexpected.push(`Unhandled JMAP method: ${name}`);
                const result = response ?? { type: 'unknownMethod' };
                responses[tag] = result;
                methodResponses.push([result.type ? 'error' : name, result, tag]);
            }
            return json({ methodResponses, sessionState: 'fixture-state' });
        }
        const response = await handle.http(pathname, request);
        if (response) return route.fulfill(response);
        if (pathname.startsWith('/api/') || pathname.startsWith('/jmap')) {
            unexpected.push(`Unhandled endpoint: ${pathname}`);
            return json({ error: 'notFound' }, 404);
        }
        return route.continue();
    });
    return { calls, oauth, errors, unexpected };
}
