import { defineConfig, devices } from '@playwright/test';

process.env["HEYNOTE_TESTS"] = "1"
const testPort = Number(process.env.HEYNOTE_TEST_PORT || 3000)
if (!Number.isInteger(testPort) || testPort < 1 || testPort > 65535) throw new Error('HEYNOTE_TEST_PORT must be a valid port number.')
const testUrl = `http://127.0.0.1:${testPort}`
const ELECTRON_E2E_SPECS = [
    '**/*-e2e.spec.js',
]

/**
 * Read environment variables from file.
 * https://github.com/motdotla/dotenv
 */
// require('dotenv').config();

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
    testDir: './tests/playwright',
    /* Run tests in files in parallel */
    fullyParallel: true,
    /* Fail the build on CI if you accidentally left test.only in the source code. */
    forbidOnly: !!process.env.CI,
    /* Retry on CI only */
    retries: process.env.CI ? 3 : 0,
    /* Opt out of parallel tests on CI. */
    //workers: process.env.CI ? 1 : undefined,
    workers: process.env.CI ? undefined : undefined,
    /* Reporter to use. See https://playwright.dev/docs/test-reporters */
    reporter: process.env.CI ? [['github'], ['html']] : 'list',
    /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
    use: {
        /* Base URL to use in actions like `await page.goto('/')`. */
        baseURL: testUrl,

        /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
        trace: 'on-first-retry',

        locale: 'en-GB',
    },

    /* Configure projects for major browsers */
    projects: [
        {
            name: 'chromium',
            testIgnore: ELECTRON_E2E_SPECS,
            use: {
                ...devices['Desktop Chrome'],
                channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL,
                contextOptions: {
                    permissions: ['clipboard-read', 'clipboard-write'],
                },
            },
        },

        {
            name: 'firefox',
            testIgnore: ELECTRON_E2E_SPECS,
            use: { ...devices['Desktop Firefox'] },
        },

        {
            name: 'webkit',
            testIgnore: ELECTRON_E2E_SPECS,
            use: { ...devices['Desktop Safari'] },
        },

        {
            name: 'electron',
            workers: 1,
            testMatch: ELECTRON_E2E_SPECS,
            use: { ...devices['Desktop Chrome'] },
        },

        /* Test against mobile viewports. */
        // {
        //   name: 'Mobile Chrome',
        //   use: { ...devices['Pixel 5'] },
        // },
        // {
        //   name: 'Mobile Safari',
        //   use: { ...devices['iPhone 12'] },
        // },

        /* Test against branded browsers. */
        // {
        //   name: 'Microsoft Edge',
        //   use: { ...devices['Desktop Edge'], channel: 'msedge' },
        // },
        // {
        //   name: 'Google Chrome',
        //   use: { ...devices['Desktop Chrome'], channel: 'chrome' },
        // },
    ],

    /* Run your local dev server before starting the tests */
    webServer: {
        command: `npx vite --host=127.0.0.1 --port=${testPort} --strictPort webapp`,
        url: testUrl,
        timeout: 10 * 1000,
        // Opt in only when the existing server is known to be Heynote.
        reuseExistingServer: !process.env.CI && process.env.HEYNOTE_REUSE_TEST_SERVER === '1',
    },
});
