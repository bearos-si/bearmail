import { expect, test as base } from '@playwright/test';
import { inviteTitle, mockBearMail, report, sender } from '../fixtures/bearmail.mjs';
import { testPassword, testUser } from '../fixtures/protocol.mjs';

const test = base.extend({
    mailOptions: [{}, { option: true }],
    server: async ({ page, mailOptions }, use) => {
        await page.clock.setFixedTime(new Date('2026-12-07T12:00:00Z'));
        const server = await mockBearMail(page, mailOptions);
        try {
            await use(server);
        } finally {
            await server.close();
        }
        expect(server.errors, 'uncaught browser errors').toEqual([]);
        expect(server.unexpected, 'unexpected outbound or API requests').toEqual([]);
    },
});

async function showConnect(page, server) {
    await page.goto(`${server.origin}/connect`);
    await page.getByRole('textbox', { name: 'Mail server' }).fill(server.origin);
}

async function passwordLogin(page, password = testPassword) {
    await page.getByRole('textbox', { name: 'Address', exact: true }).fill(testUser);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Open mailbox', exact: true }).click();
}

async function openInbox(page, server) {
    await showConnect(page, server);
    await passwordLogin(page);
    await expect(page.getByRole('heading', { name: 'Inbox' })).toBeVisible();
    await expect(page.getByText(report, { exact: true })).toBeVisible();
}

const operations = (server, method) =>
    server.calls.filter(({ name }) => name === method).map(({ args }) => args);

test('password login reports a failure, opens Inbox after correction, and clears the session on sign out @mobile @release', async ({
    page,
    server,
}) => {
    await showConnect(page, server);
    await passwordLogin(page, 'incorrect-fixture-password');
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page).toHaveURL(/\/connect$/);

    await passwordLogin(page);
    await expect(page.getByText(report, { exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/connect$/);
    await page.goto(`${server.origin}/mail`);
    await expect(page.getByRole('heading', { name: 'Your address', exact: true })).toBeVisible();
    expect(operations(server, 'Mailbox/get').length).toBeGreaterThan(0);
});

test('OAuth registration, PKCE and session restoration from a reload', async ({ page, server }) => {
    await showConnect(page, server);
    await page.getByRole('button', { name: 'Continue with BearMail' }).click();
    await expect(page.getByText(report, { exact: true })).toBeVisible();
    expect(server.oauth.map(([step]) => step)).toEqual(['register', 'authorize', 'token']);
    await page.reload();
    await expect(page.getByText(report, { exact: true })).toBeVisible();
});

test.describe('mail browsing with multiple pages', () => {
    test.use({ mailOptions: { messageCount: 52 } });

    test('paginates, searches, bulk marks, and creates a folder', async ({ page, server }) => {
        await openInbox(page, server);
        await page.getByRole('button', { name: 'Older', exact: true }).click();
        await expect(page.getByText('Older message 50', { exact: true })).toBeVisible();
        await expect(page.getByText(report, { exact: true })).toHaveCount(0);
        await page.getByRole('button', { name: 'Newer', exact: true }).click();
        await expect(page.getByText(report, { exact: true })).toBeVisible();
        await page.getByRole('textbox', { name: 'Search mail' }).fill('field report');
        await expect(page.getByRole('heading', { name: 'Search results' })).toBeVisible();
        await expect(page.getByText(inviteTitle, { exact: true })).toHaveCount(0);
        await page.getByRole('checkbox', { name: `Select ${report}` }).check();
        await page.getByRole('button', { name: 'Mark read', exact: true }).click();
        await expect
            .poll(() => operations(server, 'Email/set').at(-1)?.update?.report?.['keywords/$seen'])
            .toBe(true);
        await expect(page.getByRole('toolbar', { name: 'Selected messages' })).toHaveCount(0);
        await page.locator('.search-box').getByRole('button', { name: 'Clear', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Inbox' })).toBeVisible();
        await page.getByRole('button', { name: 'New folder' }).click();
        await page.getByPlaceholder('Folder name').fill('Roadmap');
        await page.getByRole('button', { name: 'Add', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Roadmap' })).toBeVisible();
        expect(operations(server, 'Mailbox/set').at(-1).create).toMatchObject({ folder: { name: 'Roadmap' } });
    });
});

test('deletes selected messages together and lists them in Trash @mobile @release', async ({ page, server }) => {
    await openInbox(page, server);
    await page.getByRole('checkbox', { name: 'Select all messages' }).check();
    await page.getByRole('toolbar', { name: 'Selected messages' }).getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByText('Moved 2 messages to Trash', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Your inbox is empty', exact: true })).toBeVisible();
    expect(operations(server, 'Email/set')).toEqual([{
        accountId: 'ada',
        update: { report: { mailboxIds: { trash: true } }, invite: { mailboxIds: { trash: true } } },
    }]);

    await page.getByRole('button', { name: /^Trash/ }).click();
    await expect(page.getByRole('heading', { name: 'Trash' })).toBeVisible();
    await expect(page.getByText(report, { exact: true })).toBeVisible();
    await expect(page.getByText(inviteTitle, { exact: true })).toBeVisible();
});

test('mail query failure can be retried', async ({ page, server }) => {
    server.controls.failMailQuery = true;
    await showConnect(page, server);
    await passwordLogin(page);
    const retry = page.getByRole('button', { name: 'Retry loading mail', exact: true });
    await expect(retry).toBeVisible();
    server.controls.failMailQuery = false;
    await retry.click();
    await expect(page.getByText(report, { exact: true })).toBeVisible();
});

test('a background refresh leaves the open mailbox clickable', async ({ page, server }) => {
    await openInbox(page, server);
    const pending = Promise.withResolvers();
    let refreshing = false;
    server.controls.beforeEmailQuery = (args) => {
        if (args.filter?.inMailbox === 'inbox' && args.limit === 50) {
            refreshing = true;
            return pending.promise;
        }
    };

    try {
        await page.getByRole('button', { name: 'Refresh', exact: true }).click();
        await expect.poll(() => refreshing).toBe(true);
        await page.getByText(report, { exact: true }).click();
        await expect(page.getByRole('heading', { name: report })).toBeVisible();
    } finally {
        pending.resolve();
    }
});

test('opening unread mail updates the Inbox count before the next poll @mobile @release', async ({ page, server }) => {
    await openInbox(page, server);
    const mail = page.getByRole('link', { name: /^Mail\b/ });
    await expect(mail).toHaveText(/2/);
    await page.getByText(report, { exact: true }).click();
    await expect(page.getByRole('heading', { name: report })).toBeVisible();
    await expect(mail).toHaveText(/1/);

    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.getByRole('button', { name: /^Inbox\b/ })).toHaveText(/1/);
    await page.getByText(inviteTitle, { exact: true }).click();
    await expect(page.getByRole('heading', { name: inviteTitle })).toBeVisible();
    await expect(mail).toHaveText('Mail');
});

test('reads mail safely, downloads a ZIP, and moves junk back to Inbox', async ({ page, server }) => {
    await openInbox(page, server);
    await page.getByText(report, { exact: true }).click();
    await expect(page.getByRole('heading', { name: report })).toBeVisible();
    const body = page.frameLocator('iframe[title="Message body"]');
    await expect(body.getByText('Report summary')).toBeVisible();
    await expect(body.locator('script')).toHaveCount(0);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download all as ZIP' }).click();
    expect((await download).suggestedFilename()).toMatch(/\.zip$/);
    await page.getByRole('button', { name: 'Mark as spam', exact: true }).first().click();
    await expect(page.getByText('Marked as spam', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /^Junk/ }).click();
    await page.getByText(report, { exact: true }).click();
    await page.getByRole('button', { name: 'Mark as not spam', exact: true }).click();
    await expect(page.getByText('Marked as not spam', { exact: true })).toBeVisible();
    expect(
        operations(server, 'Email/set').some(({ update }) => update?.report?.['mailboxIds/junk'] === true),
    ).toBe(true);
    expect(
        operations(server, 'Email/set').some(({ update }) => update?.report?.['mailboxIds/inbox'] === true),
    ).toBe(true);
});

test('keeps the writing position across draft autosaves @mobile @release', async ({ page, server }) => {
    await openInbox(page, server);
    await page.getByRole('link', { name: 'Compose', exact: true }).click();
    const editor = page.getByRole('textbox', { name: 'Message body' });
    const beforeSave = await editor.evaluate((element) => {
        const paragraphs = Array.from({ length: 80 }, (_, index) => {
            const paragraph = document.createElement('p');
            paragraph.textContent = `Paragraph ${index + 1} text`;
            return paragraph;
        });
        element.replaceChildren(...paragraphs);
        const writingLine = paragraphs[74];
        element.focus({ preventScroll: true });
        window.getSelection().collapse(writingLine.firstChild, 'Paragraph 75 '.length);
        writingLine.scrollIntoView({ block: 'center' });
        element.dispatchEvent(new InputEvent('input', { bubbles: true }));
        return window.scrollY;
    });
    expect(beforeSave).toBeGreaterThan(500);

    await expect(page).toHaveURL(/\/mail\/compose\/draft-\d+$/);
    const firstDraftUrl = page.url();
    expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(beforeSave, 0);
    await expect(editor).toBeFocused();
    expect(await editor.evaluate(() => {
        const selection = window.getSelection();
        return [selection.anchorNode.textContent, selection.anchorOffset];
    })).toEqual(['Paragraph 75 text', 'Paragraph 75 '.length]);

    await page.keyboard.insertText('continued ');
    await expect(editor).toContainText('Paragraph 75 continued text');
    const beforeNextSave = await page.evaluate(() => window.scrollY);
    await expect(page).not.toHaveURL(firstDraftUrl);
    await expect(page).toHaveURL(/\/mail\/compose\/draft-\d+$/);
    expect(await page.evaluate(() => window.scrollY)).toBeCloseTo(beforeNextSave, 0);
    await expect(editor).toBeFocused();
    expect(server.uploads.at(-1)).toContain('Paragraph 75 continued text');
});

test('reuses a reply attachment across autosaves and sends the message to Sent @release', async ({ page, server }) => {
    await openInbox(page, server);
    await page.getByText(report, { exact: true }).click();
    await page.getByRole('button', { name: 'Reply', exact: true }).first().click();
    await expect(page.getByLabel('To', { exact: true })).toHaveValue(/mira@example\.test/);
    await expect(page.getByRole('textbox', { name: 'Subject' })).toHaveValue(`Re: ${report}`);
    const editor = page.getByRole('textbox', { name: 'Message body' });
    await expect(editor).toBeFocused();
    await page.keyboard.insertText('Browser test reply.');
    await expect(editor.locator('p').first()).toHaveText('Browser test reply.');
    await expect(editor.locator('blockquote')).toBeVisible();
    const actions = page.getByRole('toolbar', { name: 'Compose actions' });
    const picker = page.waitForEvent('filechooser');
    await actions.getByRole('button', { name: 'Attach files' }).click();
    await (
        await picker
    ).setFiles({
        name: 'reply.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Fixture attachment'),
    });
    await expect(page.getByText('reply.txt')).toBeVisible();
    const draftCreates = () => operations(server, 'Email/set').flatMap(({ create }) => (create?.draft ? [create.draft] : []));
    await expect.poll(() => draftCreates().length).toBe(1);
    await expect(page.getByText('Saved to Drafts', { exact: true })).toBeVisible();
    await editor.fill('Updated browser test reply.');
    await expect.poll(() => draftCreates().length).toBe(2);
    await expect(page.getByText('Saved to Drafts', { exact: true })).toBeVisible();
    await actions.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Message sent', { exact: true })).toBeVisible();
    expect(server.uploads.filter((upload) => upload === 'Fixture attachment')).toHaveLength(1);
    const blobId = `upload-${server.uploads.indexOf('Fixture attachment')}`;
    expect(draftCreates()).toHaveLength(3);
    for (const draft of draftCreates()) {
        expect(draft.to).toEqual([{ email: sender }]);
        expect(draft.bodyStructure.subParts.at(-1)).toMatchObject({ blobId, name: 'reply.txt', disposition: 'attachment' });
    }
    expect(operations(server, 'EmailSubmission/set').at(-1).onSuccessUpdateEmail['#send']).toMatchObject({
        'mailboxIds/sent': true,
        'mailboxIds/drafts': null,
        'keywords/$draft': null,
    });
    await page.getByRole('button', { name: /^Sent/ }).click();
    await expect(page.getByText(`Re: ${report}`, { exact: true })).toBeVisible();
});

test('forwards the selected original attachments after reopening the draft @release', async ({ page, server }) => {
    await openInbox(page, server);
    await page.getByText(report, { exact: true }).click();
    await page.getByRole('button', { name: 'Forward', exact: true }).first().click();
    await expect(page.getByRole('textbox', { name: 'Subject' })).toHaveValue(`Fwd: ${report}`);
    await expect(page.getByLabel('Message body')).toContainText('Report summary');

    const reportFile = { blobId: 'report-file', name: 'report.txt', type: 'text/plain', disposition: 'attachment' };
    const notesFile = { ...reportFile, blobId: 'notes-file', name: 'notes.txt' };
    const indexFile = { ...reportFile, blobId: 'index-file', name: 'index.txt' };
    const draftFiles = () => operations(server, 'Email/set')
        .findLast(({ create }) => create?.draft)?.create.draft.bodyStructure.subParts.slice(1);
    const actions = page.getByRole('toolbar', { name: 'Compose actions' });
    const saved = page.getByText('Saved to Drafts', { exact: true });
    await actions.getByRole('button', { name: 'Save draft' }).click();
    await expect.poll(draftFiles).toEqual([reportFile, notesFile, indexFile]);
    await expect(saved).toBeVisible();

    await page.getByRole('button', { name: 'Remove notes.txt', exact: true }).click();
    await expect.poll(draftFiles).toEqual([reportFile, indexFile]);
    await expect(saved).toBeVisible();
    await page.getByRole('link', { name: 'Compose', exact: true }).first().click();
    await expect(page.getByRole('textbox', { name: 'Subject' })).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Remove report.txt', exact: true })).toHaveCount(0);
    await page.goBack();
    await expect(page.getByRole('button', { name: 'Remove report.txt', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove index.txt', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove notes.txt', exact: true })).toHaveCount(0);

    await page.getByLabel('To', { exact: true }).fill('recipient@example.test');
    await actions.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Message sent', { exact: true })).toBeVisible();
    expect(draftFiles()).toEqual([reportFile, indexFile]);
    expect(server.uploads).toEqual([]);
});

test('responds to an email invitation and sees the accepted event in Calendar @mobile @release', async ({
    page,
    server,
}) => {
    await openInbox(page, server);
    await page.getByText(inviteTitle, { exact: true }).click();
    const card = page.getByRole('region', { name: 'Calendar invitation' });
    await expect(card.getByText(/Awaiting your response/)).toBeVisible();
    await card.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(card.getByRole('button', { name: 'Accept', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
    );
    await page.getByRole('link', { name: 'Calendar', exact: true }).click();
    await page.getByRole('button', { name: 'agenda', exact: true }).click();
    const event = page.getByRole('button', { name: new RegExp(inviteTitle) });
    await expect(event).toBeVisible();
    await event.click();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Accept', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
    );
    expect(operations(server, 'CalendarEvent/set').at(-1)).toMatchObject({
        sendSchedulingMessages: true,
        update: { invitation: { participants: { ada: { participationStatus: 'accepted' } } } },
    });
});

test('creates a calendar event with guests, edits it, switches views, and deletes it', async ({
    page,
    server,
}) => {
    await openInbox(page, server);
    await page.getByRole('link', { name: 'Calendar', exact: true }).click();
    for (const view of ['day', 'week', 'month', 'agenda']) {
        const button = page.getByRole('button', { name: view, exact: true });
        await button.click();
        await expect(button).toHaveAttribute('aria-pressed', 'true');
    }

    await page.getByRole('button', { name: 'New event', exact: true }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Title').fill('Fixture team sync');
    await dialog.getByLabel('Guests').fill('not-an-address');
    await dialog.getByRole('button', { name: /Save/ }).click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    await dialog.getByLabel('Guests').fill('guest@example.test');
    await dialog.getByRole('button', { name: 'Save & send' }).click();
    const created = page.getByRole('button', { name: /Fixture team sync/ });
    await expect(created).toBeVisible();

    await created.click();
    await dialog.getByLabel('Title').fill('Updated team sync');
    await dialog.getByRole('button', { name: 'Save & notify' }).click();
    const updated = page.getByRole('button', { name: /Updated team sync/ });
    await expect(updated).toBeVisible();
    await updated.click();
    page.once('dialog', (prompt) => prompt.accept());
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(updated).toHaveCount(0);
    expect(
        operations(server, 'CalendarEvent/set').filter(({ sendSchedulingMessages }) => sendSchedulingMessages)
            .length,
    ).toBeGreaterThanOrEqual(2);
    expect(operations(server, 'CalendarEvent/set').at(-1).destroy).toHaveLength(1);
});

test('theme, password, signature, API keys and diagnostics use the settings UI', async ({ page, server }) => {
    await openInbox(page, server);
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Dark' }).click();
    await expect(page.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');

    await page.getByLabel('Current password', { exact: true }).fill(testPassword);
    await page.getByLabel('New password', { exact: true }).fill('new-fixture-password');
    await page.getByLabel('Confirm new password', { exact: true }).fill('new-fixture-password');
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByText('Password updated', { exact: true })).toBeVisible();

    await page.getByLabel('Email signature', { exact: true }).fill('Ada from the browser suite');
    await page.getByRole('button', { name: 'Save signature' }).click();
    await expect(page.getByText('Signature saved', { exact: true })).toBeVisible();
    expect(operations(server, 'Identity/set').at(-1).update.identity.textSignature).toContain(
        'Ada from the browser suite',
    );

    await page.getByLabel('API key name').fill('Fixture agent');
    await page.getByRole('button', { name: 'Generate API key' }).click();
    await expect(page.getByLabel('New API key')).toHaveValue('API_fixture_key_for_browser_test');
    await page.getByRole('button', { name: 'I have saved this key' }).click();
    await expect(page.getByLabel('New API key')).toHaveCount(0);
    page.once('dialog', (prompt) => prompt.accept());
    const revoke = page.getByRole('button', { name: 'Revoke Fixture agent' });
    await revoke.click();
    await expect(revoke).toHaveCount(0);
    await page.getByRole('button', { name: 'Open diagnostics' }).click();
    await expect(page.getByRole('heading', { name: 'Connection diagnostics' })).toBeVisible();
    expect(operations(server, 'x:ApiKey/set').at(-1).destroy).toHaveLength(1);
});
