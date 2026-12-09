import { expect, test as base } from '@playwright/test';
import { accountsPath, admin, mockBearOS } from '../fixtures/bearos.mjs';
import { adminOrigin } from '../fixtures/protocol.mjs';

const test = base.extend({
    adminOptions: [{}, { option: true }],
    server: async ({ page, adminOptions }, use) => {
        const server = await mockBearOS(page, adminOptions);
        await use(server);
        expect(server.errors, 'uncaught browser errors').toEqual([]);
        expect(server.unexpected, 'unexpected outbound or API requests').toEqual([]);
    },
});

function accountRow(page, email) {
    return page.getByRole('row').filter({ has: page.getByRole('link', { name: email, exact: true }) });
}

async function openAccount(page, email) {
    // The table cell is the pointer target for the stretched row link.
    await accountRow(page, email).getByRole('rowheader').click({ force: true });
}

async function openAccounts(page) {
    await page.goto(adminOrigin + accountsPath);
    await expect(accountRow(page, admin.emailAddress)).toBeVisible();
    await expect(page.getByRole('table', { name: 'Accounts' })).not.toHaveAttribute('aria-busy', 'true');
}

async function blankUserForm(page) {
    await expect(page).toHaveURL(/\/x:Account\/User\/new$/);
    await expect(page.getByRole('heading', { name: 'Create user' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Username', exact: true })).toHaveValue('');
    const password = page.getByLabel(/^Password\*?$/);
    const confirmation = page.getByLabel('Confirm password', { exact: true });
    for (const input of [password, confirmation]) {
        await expect(input).toHaveValue('');
        await expect(input).toHaveAttribute('autocomplete', 'new-password');
    }
    await page.getByRole('button', { name: 'Show value', exact: true }).click();
    await expect(password).toHaveValue('');
    await page.getByRole('button', { name: 'Hide value', exact: true }).click();
}

async function expectPasswordMismatch(save, confirmation) {
    await save.click();
    await expect(confirmation).toHaveAccessibleDescription('The passwords do not match.');
    await expect(confirmation).toBeFocused();
}

test('Create User receives the click when row positioning is unavailable @mobile @release', async ({
    page,
    server,
}) => {
    await openAccounts(page);
    // Older table layout engines can ignore position: relative on <tr>.
    await page.addStyleTag({ content: 'tbody tr { position: static !important; }' });
    // Dispatch to the button's coordinates even if another element intercepts the pointer.
    await page.getByRole('button', { name: 'Create user' }).click({ force: true });
    await blankUserForm(page);
    expect(
        server.calls.filter(({ name, args }) => name === 'x:Account/get' && args.ids?.includes(admin.id)),
    ).toEqual([]);

    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(accountRow(page, admin.emailAddress)).toBeVisible();
    await expect(page.getByRole('table', { name: 'Accounts' })).not.toHaveAttribute('aria-busy', 'true');
    // The row link is supposed to receive a click on the adjacent cell.
    await accountRow(page, admin.emailAddress)
        .getByRole('cell', { name: admin.description, exact: true })
        .click({ force: true });
    await expect(page).toHaveURL(/\/A1$/);
    await expect(page.getByRole('heading', { name: 'Edit user' })).toBeVisible();
});

test('Create User also works during an in-flight list refresh @release', async ({ page, server }) => {
    await openAccounts(page);
    await openAccount(page, admin.emailAddress);
    await expect(page.getByRole('heading', { name: 'Edit user' })).toBeVisible();

    let release;
    const pending = new Promise((resolve) => {
        release = resolve;
    });
    server.controls.accountQuery = () => pending;
    try {
        await page.getByRole('button', { name: 'Cancel' }).click();
        await expect(page.getByRole('table', { name: 'Accounts' })).toHaveAttribute('aria-busy', 'true');
        await page.getByRole('button', { name: 'Create user' }).click({ timeout: 4000 });
        await blankUserForm(page);
    } finally {
        release();
    }
});

test('user creation validates the form and edits and deletes the new record @release', async ({ page, server }) => {
    await openAccounts(page);
    await page.getByRole('button', { name: 'Create user' }).click();
    await blankUserForm(page);
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Please correct the errors below.' })).toBeVisible();
    expect(server.calls.some(({ name }) => name === 'x:Account/set')).toBe(false);

    await page.getByRole('textbox', { name: 'Username', exact: true }).fill('new-user');
    await page.getByLabel(/^Password\*?$/).fill('new-password-fixture');
    await page.getByRole('textbox', { name: /^Full Name/ }).fill('New account');
    await page.getByRole('button', { name: 'Choose Domain' }).click();
    await page.getByRole('option', { name: 'example.test' }).click();
    const confirmation = page.getByLabel('Confirm password', { exact: true });
    const create = page.getByRole('button', { name: 'Create', exact: true });
    await expectPasswordMismatch(create, confirmation);
    expect(server.calls.some(({ name }) => name === 'x:Account/set')).toBe(false);
    await confirmation.fill('new-password-fixture');

    server.controls.createError = {
        type: 'invalidProperties',
        properties: ['name'],
        description: 'Name already exists',
    };
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: /Name already exists|invalid/i })).toBeVisible();
    await expect(page).toHaveURL(/\/new$/);
    server.controls.createError = undefined;
    await page.getByRole('button', { name: 'Create', exact: true }).click();

    const created = accountRow(page, 'new-user@example.test');
    await expect(created).toBeVisible();
    const { args } = server.calls.filter(({ name, args }) => name === 'x:Account/set' && args.create).at(-1);
    expect(Object.values(args.create)[0]).toMatchObject({
        '@type': 'User',
        name: 'new-user',
        domainId: 'D1',
        description: 'New account',
        credentials: { 0: { secret: 'new-password-fixture' } },
    });
    expect(args.update).toBeUndefined();

    await openAccount(page, 'new-user@example.test');
    const fullName = page.getByRole('textbox', { name: /^Full Name/ });
    await fullName.fill('Updated account');
    await fullName.press('Tab');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(created.getByRole('cell', { name: 'Updated account', exact: true })).toBeVisible();
    await openAccount(page, 'new-user@example.test');
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page).toHaveURL(/\/User$/);
    await expect(created).toHaveCount(0);
    expect(
        server.calls.filter(({ name, args }) => name === 'x:Account/set' && args.destroy).at(-1).args.destroy,
    ).toEqual(['A3']);
});

test('administrators must confirm a replacement user password @release', async ({ page, server }) => {
    await openAccounts(page);
    await openAccount(page, admin.emailAddress);
    const password = page.getByLabel(/^Password\*?$/);
    const confirmation = page.getByLabel('Confirm password', { exact: true });
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await expect(password).toHaveValue('');
    await password.fill('replacement-admin-password');
    await confirmation.fill('a-different-password');
    await expectPasswordMismatch(save, confirmation);
    expect(server.calls.some(({ name }) => name === 'x:Account/set')).toBe(false);

    await confirmation.fill('replacement-admin-password');
    await save.click();
    await expect(page).toHaveURL(/\/User$/);
    expect(server.calls.find(({ name }) => name === 'x:Account/set').args.update).toEqual({
        [admin.id]: { 'credentials/0/secret': 'replacement-admin-password' },
    });
});

test('account password settings require confirmation and clear it after saving @release', async ({ page, server }) => {
    await page.goto(`${adminOrigin}/account/Account/x:AccountPassword/singleton`);
    const current = page.getByLabel(/^Current Password/);
    const password = page.getByLabel(/^New Password/);
    const confirmation = page.getByLabel('Confirm password', { exact: true });
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await current.fill('old-admin-password');
    await password.fill('replacement-admin-password');
    await confirmation.fill('a-different-password');
    await expectPasswordMismatch(save, confirmation);
    expect(server.calls.some(({ name }) => name === 'x:AccountPassword/set')).toBe(false);

    await confirmation.fill('replacement-admin-password');
    await save.click();
    await expect(page.getByText('Saved successfully')).toBeVisible();
    expect(server.calls.find(({ name }) => name === 'x:AccountPassword/set').args.update).toEqual({
        singleton: { currentSecret: 'old-admin-password', secret: 'replacement-admin-password' },
    });
    for (const input of [current, password, confirmation]) await expect(input).toHaveValue('');
});

test('an HTTP authentication challenge after a password change uses BearOS sign-in @release', async ({ page, server }) => {
    await page.addInitScript(() => {
        const fetchFromBrowser = window.fetch;
        window.fetch = (input, init) => {
            const request = new Request(input, init);
            if (new URL(request.url).pathname === '/jmap') window.jmapCredentials = request.credentials;
            return fetchFromBrowser(input, init);
        };
    });
    await page.route(`${adminOrigin}/jmap`, async (route) => {
        if (!server.calls.some(({ name }) => name === 'x:AccountPassword/set')) return route.fallback();
        return route.fulfill({ status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Stalwart Server"' } });
    });

    await page.goto(`${adminOrigin}/admin/Account/x:AccountPassword/singleton`);
    await page.getByLabel(/^Current Password/).fill('old-admin-password');
    await page.getByLabel(/^New Password/).fill('replacement-admin-password');
    await page.getByLabel('Confirm password', { exact: true }).fill('replacement-admin-password');
    await page.getByRole('button', { name: 'Save', exact: true }).click();

    await expect(page).toHaveURL(/\/admin\/login$/);
    await expect(page.getByText('Your session has expired. Please sign in again.')).toBeVisible();
    expect(await page.evaluate(() => window.jmapCredentials)).toBe('omit');
    expect(server.calls.filter(({ name }) => name === 'x:AccountPassword/set')).toHaveLength(1);
});

test('a dirty account editor lets the user keep or discard changes', async ({ page, server }) => {
    await openAccounts(page);
    await openAccount(page, admin.emailAddress);
    await page.getByRole('textbox', { name: /^Full Name/ }).fill('Unsaved name');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /keep editing|stay/i }).click();
    await expect(page.getByRole('textbox', { name: /^Full Name/ })).toHaveValue('Unsaved name');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await dialog.getByRole('button', { name: 'Leave' }).click();
    await expect(
        accountRow(page, admin.emailAddress).getByRole('cell', { name: admin.description, exact: true }),
    ).toBeVisible();
    expect(server.calls.some(({ name }) => name === 'x:Account/set')).toBe(false);
});

test('directory filters survive a reload and clear back to all users', async ({ page, server }) => {
    await openAccounts(page);
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    const filters = page.getByRole('search', { name: 'Filters' });
    await filters.getByRole('searchbox', { name: 'Name', exact: true }).fill('staff');
    await filters.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(accountRow(page, admin.emailAddress)).toHaveCount(0);
    await expect(accountRow(page, 'staff@example.test')).toBeVisible();
    await page.reload();
    await expect(accountRow(page, 'staff@example.test')).toBeVisible();
    await expect(accountRow(page, admin.emailAddress)).toHaveCount(0);
    await filters.getByRole('button', { name: 'Reset' }).click();
    await expect(accountRow(page, admin.emailAddress)).toBeVisible();
    expect(
        server.calls.some(
            ({ name, args }) => name === 'x:Account/query' && JSON.stringify(args.filter).includes('staff'),
        ),
    ).toBe(true);
});

test('account settings save through the singleton form on the account mount', async ({ page, server }) => {
    const url = `${adminOrigin}/account/Account/x:AccountSettings/singleton`;
    await page.goto(url);
    const description = page.getByRole('textbox', { name: /^Description/ });
    await description.fill('Browser fixture account');
    await description.press('Tab');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect
        .poll(() => server.calls.find(({ name }) => name === 'x:AccountSettings/set')?.args.update)
        .toEqual({ singleton: { description: 'Browser fixture account' } });
    await page.reload();
    await expect(description).toHaveValue('Browser fixture account');
});

test('management actions require confirmation before they submit', async ({ page, server }) => {
    await page.goto(`${adminOrigin}/admin/Management/x:Action`);
    await page.getByRole('button', { name: /^Update applications/i }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toBeVisible();
    expect(server.calls.some(({ name }) => name === 'x:Action/set')).toBe(false);
    await confirm.getByRole('button', { name: 'Execute', exact: true }).click();
    await expect(page.getByText('Action executed successfully.')).toBeVisible();
    expect(
        Object.values(server.calls.find(({ name }) => name === 'x:Action/set').args.create)[0],
    ).toMatchObject({ '@type': 'UpdateApps' });
});

test.describe('restricted permissions', () => {
    test.use({ adminOptions: { permissions: ['sysAccountGet', 'sysAccountQuery'] } });

    test('read-only administrators can open users without mutation controls', async ({ page, server }) => {
        await openAccounts(page);
        await expect(page.getByRole('button', { name: 'Create user' })).toHaveCount(0);
        await openAccount(page, admin.emailAddress);
        await expect(page).toHaveURL(/\/A1$/);
        await expect(page.getByRole('main').getByText(admin.description, { exact: true })).toBeAttached();
        await expect(page.getByRole('button', { name: /Save|Delete/ })).toHaveCount(0);
        expect(server.calls.some(({ name }) => name === 'x:Account/set')).toBe(false);
    });
});

test.describe('authentication', () => {
    test.use({ adminOptions: { signedIn: false } });

    test('OAuth registration and PKCE restore the admin deep link and allow logout', async ({
        page,
        server,
    }) => {
        await page.goto(adminOrigin + accountsPath);
        await expect(page).toHaveURL(/\/admin\/login$/);
        await page.getByRole('textbox', { name: /account name/i }).fill(admin.emailAddress);
        await page.getByRole('button', { name: 'Continue' }).click();
        await expect(accountRow(page, admin.emailAddress)).toBeVisible();
        await expect(page).toHaveURL(adminOrigin + accountsPath);
        expect(server.oauth.map(([step]) => step)).toEqual(['register', 'authorize', 'token']);
        await page.getByRole('button', { name: 'User menu' }).click();
        await page.getByRole('menuitem', { name: /log\s*out/i }).click();
        await expect(page).toHaveURL(/\/admin\/login$/);
    });
});
