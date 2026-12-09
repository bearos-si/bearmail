import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { adminOrigin, accountId, bearer, interceptServer, sessionFor } from './protocol.mjs';

export const schema = JSON.parse(
    gunzipSync(readFileSync(new URL('../../../resources/schema/schema.json.gz', import.meta.url))),
);
export const accountsPath = '/admin/Management/x:Account/User';
export const admin = {
    id: 'A1',
    '@type': 'User',
    name: 'admin',
    domainId: 'D1',
    emailAddress: 'admin@example.test',
    description: 'Test administrator',
    locale: 'en_US',
    credentials: { 0: { '@type': 'Password', secret: '****' } },
};
const user = {
    id: 'A2',
    '@type': 'User',
    name: 'staff',
    domainId: 'D1',
    emailAddress: 'staff@example.test',
    description: 'Test staff',
};

export async function mockBearOS(
    page,
    { permissions = schema.enums.Permission.map(({ name }) => name), signedIn = true } = {},
) {
    const accountRows = new Map([admin, user].map((row) => [row.id, { ...row }]));
    const domain = { id: 'D1', name: 'example.test', isEnabled: true };
    const session = sessionFor(
        adminOrigin,
        ['urn:ietf:params:jmap:core', 'urn:stalwart:jmap'],
        admin.emailAddress,
    );
    const settings = { id: 'singleton', description: '', locale: 'en', timeZone: 'Etc/UTC' };
    const controls = { accountQuery: undefined, createError: undefined };
    let nextId = 3;

    if (signedIn) {
        await page.addInitScript(
            ({ accessToken }) => {
                sessionStorage.setItem('stalwart-auth', JSON.stringify({ state: { accessToken }, version: 0 }));
            },
            { accessToken: bearer.slice('Bearer '.length) },
        );
    }

    const capture = await interceptServer(page, {
        origin: adminOrigin,
        oauthRedirectPath: '/admin/oauth/callback',
        handle: {
            http(path, request) {
                if (path === '/api/logo') return { status: 404 };
                if (path === '/api/schema') return { json: schema };
                if (path === '/jmap/session' || path === '/api/account') {
                    if (request.headers().authorization !== bearer) return { status: 401 };
                    return {
                        json:
                            path === '/jmap/session'
                                ? session
                                : { permissions, edition: 'community', locale: 'en' },
                    };
                }
            },
            async jmap(method, args, results) {
                const [object, action] = method.split('/');
                if (!schema.objects[object] || args.accountId !== accountId) return;
                if (method === 'x:Account/query') await controls.accountQuery?.(args);

                const objectType = schema.objects[object];
                let rows = [];
                if (object === 'x:Account') rows = [...accountRows.values()];
                else if (object === 'x:Domain') rows = [domain];
                else if (object === 'x:Authentication') rows = [{ id: 'singleton', directoryId: null }];
                else if (object === 'x:AccountSettings') rows = [settings];
                else if (object === 'x:AccountPassword') {
                    rows = [{ id: 'singleton', secret: '****', currentSecret: null, otpAuth: null }];
                }
                else if (objectType.type === 'singleton') rows = [{ id: 'singleton' }];

                if (action === 'query') {
                    const filter = args.filter ?? {};
                    const matches = (row, criteria) => {
                        if (criteria.operator === 'AND')
                            return criteria.conditions.every((part) => matches(row, part));
                        return Object.entries(criteria).every(([key, value]) => {
                            if (key === 'text') return JSON.stringify(row).includes(value);
                            return row[key] === value;
                        });
                    };
                    const ids = rows.filter((row) => matches(row, filter)).map(({ id }) => id);
                    return { accountId, queryState: 'fixture-query', position: 0, ids, total: ids.length };
                }
                if (action === 'get') {
                    const ids = args.ids ?? results[args['#ids']?.resultOf]?.ids;
                    return {
                        accountId,
                        state: 'fixture',
                        list: rows.filter(({ id }) => !ids || ids.includes(id)),
                    };
                }
                if (method === 'x:Action/set') {
                    return {
                        accountId,
                        created: Object.fromEntries(
                            Object.keys(args.create ?? {}).map((key) => [key, { id: 'action' }]),
                        ),
                    };
                }
                if (method === 'x:AccountSettings/set') {
                    Object.assign(settings, args.update?.singleton);
                    return { accountId, updated: { singleton: null } };
                }
                if (method === 'x:AccountPassword/set') return { accountId, updated: { singleton: null } };
                if (method !== 'x:Account/set') return;
                const created = {};
                const updated = {};
                const destroyed = [];
                const notCreated = {};
                for (const [key, input] of Object.entries(args.create ?? {})) {
                    if (controls.createError) {
                        notCreated[key] = controls.createError;
                        continue;
                    }
                    const id = `A${nextId++}`;
                    const credentials = Object.fromEntries(
                        Object.entries(input.credentials ?? {}).map(([key, value]) => [key, { ...value, secret: '****' }]),
                    );
                    accountRows.set(id, { ...input, credentials, id, emailAddress: `${input.name}@${domain.name}` });
                    created[key] = { id };
                }
                for (const [id, patch] of Object.entries(args.update ?? {})) {
                    if (!accountRows.has(id)) return { type: 'notFound' };
                    Object.assign(accountRows.get(id), patch);
                    updated[id] = null;
                }
                for (const id of args.destroy ?? []) {
                    if (accountRows.delete(id)) destroyed.push(id);
                }
                return { accountId, created, updated, destroyed, notCreated };
            },
        },
    });
    return { ...capture, controls };
}
