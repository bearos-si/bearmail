import { createServer, request as requestUpstream } from 'node:http';
import { accountId, basic, bearer, interceptServer, mailOrigin, sessionFor, testUser } from './protocol.mjs';

export const report = 'Quarterly field report';
export const inviteTitle = 'Planning invitation';
export const sender = 'mira@example.test';

const capabilityNames = [
    'urn:ietf:params:jmap:core',
    'urn:ietf:params:jmap:mail',
    'urn:ietf:params:jmap:submission',
    'urn:ietf:params:jmap:calendars',
    'urn:ietf:params:jmap:calendars:parse',
    'urn:ietf:params:jmap:sieve',
    'urn:stalwart:jmap',
];

function message(id, subject, receivedAt, extra = {}) {
    return {
        id,
        subject,
        receivedAt,
        blobId: id + '-blob',
        threadId: id,
        from: [{ email: sender, name: 'Mira Chen' }],
        to: [{ email: testUser }],
        mailboxIds: { inbox: true },
        keywords: {},
        preview: 'Fixture email body',
        textBody: [{ partId: 'text' }],
        bodyValues: { text: { value: 'Fixture email body' } },
        hasAttachment: Boolean(extra.attachments),
        ...extra,
    };
}

function includesFilter(email, filter) {
    if (filter?.operator === 'AND') return filter.conditions.every((part) => includesFilter(email, part));
    if (filter?.operator === 'OR') return filter.conditions.some((part) => includesFilter(email, part));
    if (!filter) return true;
    return (
        (!filter.inMailbox || email.mailboxIds[filter.inMailbox]) &&
        (!filter.hasKeyword || email.keywords[filter.hasKeyword]) &&
        (!filter.notKeyword || !email.keywords[filter.notKeyword]) &&
        (!filter.hasAttachment || email.hasAttachment) &&
        (!filter.text || JSON.stringify(email).toLowerCase().includes(filter.text.toLowerCase()))
    );
}

function applyPatch(record, patch) {
    for (const [key, value] of Object.entries(patch)) {
        const parts = key.split('/').map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
        const property = parts.pop();
        const target = parts.reduce((parent, child) => (parent[child] ??= {}), record);
        if (value === null) delete target[property];
        else target[property] = value;
    }
}

function setRecords(records, args, create) {
    const created = {};
    const updated = {};
    const destroyed = [];
    for (const [key, input] of Object.entries(args.create ?? {})) {
        const item = create(input);
        records.set(item.id, item);
        created[key] = { id: item.id };
    }
    for (const [id, patch] of Object.entries(args.update ?? {})) {
        const item = records.get(id);
        if (!item) throw new Error(`Unknown fixture record ${id}`);
        applyPatch(item, patch);
        updated[id] = null;
    }
    for (const id of args.destroy ?? []) {
        if (records.delete(id)) destroyed.push(id);
    }
    return { accountId, created, updated, destroyed };
}

// WebKit request interception omits Blob upload bodies. Capture the actual HTTP
// bytes on the same origin and proxy asset requests to the portal's own server.
async function startPortal(uploads) {
    const server = createServer(async (request, response) => {
        if (request.method === 'POST' && request.url === `/upload/${accountId}`) {
            if (![basic, bearer].includes(request.headers.authorization)) {
                response.writeHead(401).end();
                return;
            }
            const chunks = [];
            for await (const chunk of request) chunks.push(chunk);
            const data = Buffer.concat(chunks);
            const blobId = `upload-${uploads.length}`;
            uploads.push(data.toString('utf8'));
            response.writeHead(201, { 'Content-Type': 'application/json' });
            response.end(
                JSON.stringify({ accountId, blobId, type: request.headers['content-type'], size: data.length }),
            );
            return;
        }
        const upstream = new URL(mailOrigin);
        const upstreamRequest = requestUpstream(
            {
                hostname: upstream.hostname,
                port: upstream.port,
                path: request.url,
                method: request.method,
            },
            (result) => {
                response.writeHead(result.statusCode, result.headers);
                result.pipe(response);
            },
        );
        upstreamRequest.on('error', () => response.writeHead(502).end());
        request.pipe(upstreamRequest);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return {
        origin: `http://127.0.0.1:${server.address().port}`,
        close: () =>
            new Promise((resolve) => {
                server.close(resolve);
                server.closeAllConnections();
            }),
    };
}

export async function mockBearMail(page, { messageCount = 2, availableCapabilities = capabilityNames } = {}) {
    const identity = {
        id: 'identity',
        name: 'Ada Rivera',
        email: testUser,
        textSignature: '',
        htmlSignature: '',
    };
    const calendar = {
        id: 'calendar',
        name: 'Default',
        color: '#287f77',
        isVisible: true,
        myRights: { mayWriteAll: true },
    };
    const invitation = {
        id: 'invitation',
        uid: 'fixture-invitation@example.test',
        title: inviteTitle,
        start: '2026-12-08T10:00:00',
        duration: 'PT1H',
        timeZone: 'Etc/UTC',
        calendarIds: { calendar: true },
        organizerCalendarAddress: `mailto:${sender}`,
        participants: {
            ada: {
                calendarAddress: `mailto:${testUser}`,
                participationStatus: 'needs-action',
                expectReply: true,
            },
        },
    };
    const emails = new Map(
        [
            message('report', report, '2026-12-07T10:00:00Z', {
                htmlBody: [{ partId: 'html' }],
                bodyValues: {
                    html: { value: '<p>Report summary</p><script>window.fixtureScriptRan = true</script>' },
                },
                attachments: [
                    { blobId: 'report-file', type: 'text/plain', name: 'report.txt', size: 18 },
                    { blobId: 'notes-file', type: 'text/plain', name: 'notes.txt', size: 18 },
                    { blobId: 'index-file', type: 'text/plain', name: 'index.txt', size: 18 },
                ],
            }),
            message('invite', inviteTitle, '2026-12-06T10:00:00Z', {
                attachments: [{ blobId: 'invite-file', type: 'text/calendar', name: 'invite.ics', size: 18 }],
            }),
            ...Array.from({ length: messageCount - 2 }, (_, i) =>
                message(
                    `old-${i}`,
                    `Older message ${i + 1}`,
                    new Date(Date.UTC(2026, 10, 30 - i)).toISOString(),
                ),
            ),
        ].map((item) => [item.id, item]),
    );
    const events = new Map([[invitation.id, structuredClone(invitation)]]);
    const mailboxes = new Map(
        ['inbox', 'drafts', 'sent', 'archive', 'trash', 'junk'].map((id, i) => [
            id,
            { id, name: id[0].toUpperCase() + id.slice(1), role: id, sortOrder: i },
        ]),
    );
    const apiKeys = new Map();
    const scripts = new Map();
    const uploads = [];
    const controls = { failMailQuery: false, beforeEmailQuery: undefined };
    let nextId = 1;
    const list = (rows, ids) => ({
        accountId,
        state: 'fixture',
        list: [...rows].filter(({ id }) => !ids || ids.includes(id)),
    });
    const query = (ids, args) => ({
        accountId,
        queryState: 'fixture',
        position: args.position ?? 0,
        total: ids.length,
        ids: ids.slice(args.position ?? 0, (args.position ?? 0) + (args.limit ?? ids.length)),
    });

    const portal = await startPortal(uploads);
    const capture = await interceptServer(page, {
        origin: portal.origin,
        oauthRedirectPath: '/login',
        handle: {
            http(path, request) {
                if (path === '/jmap/session' || path === '/.well-known/jmap') {
                    const valid = [basic, bearer].includes(request.headers().authorization);
                    return valid ? { json: sessionFor(portal.origin, availableCapabilities) } : { status: 401 };
                }
                if (path.startsWith('/download/'))
                    return { body: 'Fixture attachment\n', contentType: 'application/octet-stream' };
            },
            async jmap(method, args, results) {
                if (args.accountId !== accountId) return;
                const ids = args.ids ?? results[args['#ids']?.resultOf]?.ids;
                switch (method) {
                    case 'Mailbox/get':
                        return list(
                            [...mailboxes.values()].map((box) => {
                                const inMailbox = [...emails.values()].filter(
                                    ({ mailboxIds }) => mailboxIds[box.id],
                                );
                                return {
                                    ...box,
                                    totalEmails: inMailbox.length,
                                    unreadEmails: inMailbox.filter(({ keywords }) => !keywords.$seen).length,
                                };
                            }),
                            ids,
                        );
                    case 'Mailbox/set':
                        return setRecords(mailboxes, args, (input) => ({ ...input, id: `folder-${nextId++}` }));
                    case 'Identity/get':
                        return list([identity], ids);
                    case 'Identity/set':
                        Object.assign(identity, args.update?.identity);
                        return { accountId, updated: { identity: null } };
                    case 'Email/query': {
                        await controls.beforeEmailQuery?.(args);
                        if (controls.failMailQuery)
                            return { type: 'serverFail', description: 'Fixture mail error' };
                        const direction = args.sort?.[0]?.isAscending ? 1 : -1;
                        const ordered = [...emails.values()]
                            .filter((item) => includesFilter(item, args.filter))
                            .sort((a, b) => direction * a.receivedAt.localeCompare(b.receivedAt));
                        return query(
                            ordered.map(({ id }) => id),
                            args,
                        );
                    }
                    case 'Thread/get': {
                        const threads = new Map();
                        const ordered = [...emails.values()].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
                        for (const { id, threadId } of ordered) {
                            const thread = threads.get(threadId) ?? { id: threadId, emailIds: [] };
                            thread.emailIds.push(id);
                            threads.set(threadId, thread);
                        }
                        return list(threads.values(), ids);
                    }
                    case 'Email/get':
                        return list(emails.values(), ids);
                    case 'Email/set':
                        return setRecords(emails, args, (input) => {
                            const id = `draft-${nextId++}`;
                            const attachments = input.bodyStructure?.subParts.filter(({ disposition }) => disposition === 'attachment');
                            return message(id, input.subject, '2026-12-07T12:00:00Z', { ...input, attachments });
                        });
                    case 'Email/import': {
                        const created = {};
                        for (const [key, input] of Object.entries(args.emails ?? {})) {
                            const mime = uploads[Number(input.blobId.slice('upload-'.length))];
                            const id = `draft-${nextId++}`;
                            const subject = mime.match(/^Subject: (.*)\r?$/m)?.[1]?.trim() ?? '(no subject)';
                            emails.set(id, message(id, subject, '2026-12-07T12:00:00Z', input));
                            created[key] = { id };
                        }
                        return { accountId, created };
                    }
                    case 'EmailSubmission/set': {
                        const [key, submission] = Object.entries(args.create)[0];
                        const email = emails.get(submission.emailId);
                        applyPatch(email, args.onSuccessUpdateEmail[`#${key}`]);
                        return { accountId, created: { [key]: { id: 'submission' } } };
                    }
                    case 'Calendar/get':
                        return list([calendar], ids);
                    case 'ParticipantIdentity/get':
                        return list(
                            [{ id: 'ada', calendarAddress: `mailto:${testUser}`, isDefault: true }],
                            ids,
                        );
                    case 'CalendarEvent/query':
                        return query(
                            [...events.values()]
                                .filter(({ uid }) => !args.filter?.uid || args.filter.uid === uid)
                                .map(({ id }) => id),
                            args,
                        );
                    case 'CalendarEvent/get':
                        return list(events.values(), ids);
                    case 'CalendarEvent/parse':
                        return { accountId, parsed: { 'invite-file': [invitation] } };
                    case 'CalendarEvent/set':
                        return setRecords(events, args, (input) => ({ ...input, id: `event-${nextId++}` }));
                    case 'SieveScript/query':
                        return query([...scripts.keys()], args);
                    case 'SieveScript/get':
                        return list(scripts.values(), ids);
                    case 'SieveScript/set':
                        return setRecords(scripts, args, (input) => ({
                            ...input,
                            id: 'fixture-sieve',
                            isActive: true,
                        }));
                    case 'x:AccountPassword/set':
                        return { accountId, updated: { singleton: null } };
                    case 'x:ApiKey/query':
                        return query([...apiKeys.keys()], args);
                    case 'x:ApiKey/get':
                        return list(apiKeys.values(), ids);
                    case 'x:ApiKey/set': {
                        const result = setRecords(apiKeys, args, (input) => ({
                            ...input,
                            id: `key-${nextId++}`,
                        }));
                        for (const item of Object.values(result.created))
                            item.secret = 'API_fixture_key_for_browser_test';
                        return result;
                    }
                }
            },
        },
    });
    return { ...capture, ...portal, controls, uploads };
}
