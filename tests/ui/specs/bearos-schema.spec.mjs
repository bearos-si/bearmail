import { expect, test as base } from '@playwright/test';
import { mockBearOS, schema } from '../fixtures/bearos.mjs';
import { adminOrigin } from '../fixtures/protocol.mjs';

const test = base.extend({
    server: async ({ page }, use) => {
        const server = await mockBearOS(page);
        await use(server);
        expect(server.errors, 'uncaught browser errors').toEqual([]);
        expect(server.unexpected, 'unexpected outbound or API requests').toEqual([]);
    },
});

function* layoutLinks(items) {
    for (const item of items) {
        if ('link' in item) yield item.link;
        else if ('container' in item) yield* layoutLinks(item.container.items);
        else if (item.type === 'container') yield* layoutLinks(item.items);
        else if (item.type === 'link') yield item;
    }
}

const permissions = new Set(schema.enums.Permission.map(({ name }) => name));
function communityScreen(link) {
    const view = schema.objects[link.viewName];
    if (!view) return link.viewName === 'CustomComponent/LiveDelivery' ? { kind: 'custom' } : null;

    const objectName = view.type === 'view' ? view.objectName : link.viewName;
    const object = schema.objects[objectName];
    if (!object || object.enterprise) return null;
    const canCreate = permissions.has(`${object.permissionPrefix}Create`);
    if (!canCreate && !permissions.has(`${object.permissionPrefix}Get`)) return null;

    if (objectName === 'x:Action') return { kind: 'action' };
    if (object.type === 'singleton') return { kind: 'singleton' };

    const list = schema.lists[link.viewName] ?? schema.lists[objectName];
    return { kind: 'list', list, canCreate };
}

const groups = new Map();
for (const layout of schema.layouts) {
    const links = [...layoutLinks(layout.items)].flatMap((link) => {
        const screen = communityScreen(link);
        return screen ? [{ ...link, ...screen }] : [];
    });
    groups.set(layout.name, links);
}

for (const [section, screens] of groups) {
    for (let start = 0; start < screens.length; start += 12) {
        const group = screens.slice(start, start + 12);
        test(`BearOS community schema ${section} screens ${start + 1}–${start + group.length}`, async ({
            page,
            server,
        }) => {
            test.setTimeout(group.length * 12000);
            for (const screen of group) {
                await test.step(`${screen.name} (${screen.viewName})`, async () => {
                    const mount = section === 'Account' ? 'account' : 'admin';
                    const url = `${adminOrigin}/${mount}/${section}/${screen.viewName}`;
                    const main = page.getByRole('main');
                    await page.goto(url);
                    await expect(page).toHaveURL(url);

                    if (screen.kind === 'list' && screen.list) {
                        await expect(
                            main.getByRole('table', { name: screen.list.title, exact: true }),
                        ).toBeVisible();
                        if (screen.canCreate) {
                            const title = `Create ${screen.list.singularName}`;
                            await main
                                .getByRole('button', { name: title, exact: true })
                                .click({ timeout: 5000 });
                            await expect(page).toHaveURL(`${url}/new`);
                            await expect(main.getByRole('heading', { name: title, exact: true })).toBeVisible();
                        }
                    } else if (screen.kind === 'list') {
                        await expect(main.getByText('This view has no list configured.')).toBeVisible();
                    } else {
                        await expect(main.getByRole('heading', { level: 1 })).toBeVisible();
                    }
                    await expect(main.getByRole('alert')).toHaveCount(0);
                });
            }
            expect(server.calls.some(({ name }) => name.endsWith('/set'))).toBe(false);
        });
    }
}
