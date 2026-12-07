import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const webmail = process.env.BEARMAIL_UI_SERVER_DIR ?? fileURLToPath(new URL('../../webui/', import.meta.url));
const executable = (name) => process.env[`UI_${name.toUpperCase()}_EXECUTABLE`];

function project(name, device, extra = {}) {
    const browserName = devices[device].defaultBrowserType;
    const executablePath = executable(browserName);
    return {
        name,
        use: {
            ...devices[device],
            locale: 'en-US',
            timezoneId: 'UTC',
            ...(executablePath ? { launchOptions: { executablePath } } : {}),
        },
        ...extra,
    };
}

export default defineConfig({
    testDir: './specs',
    fullyParallel: true,
    workers: process.env.CI ? 2 : 3,
    forbidOnly: Boolean(process.env.CI),
    reporter: [['list'], ['html', { open: 'never' }]],
    use: {
        actionTimeout: 8000,
        serviceWorkers: 'block',
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
    },
    projects: [
        project('chromium', 'Desktop Chrome'),
        project('firefox', 'Desktop Firefox'),
        project('webkit', 'Desktop Safari'),
        project('mobile', 'Pixel 7', { grep: /@mobile/ }),
    ],
    webServer: [
        {
            command: 'node fixtures/serve-bearos.mjs',
            url: 'http://127.0.0.1:4380/admin/',
            reuseExistingServer: false,
        },
        {
            command: 'node server.mjs',
            cwd: webmail,
            env: { WEBUI_HOST: '127.0.0.1', WEBUI_PORT: '4381' },
            url: 'http://127.0.0.1:4381/',
            reuseExistingServer: false,
        },
    ],
});
