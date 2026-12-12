const path = require('node:path')
const { readFileSync } = require('node:fs')
const { spawnSync } = require('node:child_process')

if (process.platform !== 'darwin' || !['arm64', 'x64'].includes(process.arch)) {
    throw new Error('Build the local DMG on an Apple Silicon or Intel Mac.')
}
if (Number(process.versions.node.split('.')[0]) < 24) {
    throw new Error('Use Node 24 or newer. Run nvm use before building.')
}

const root = path.resolve(__dirname, '../..')
const config = require(path.join(root, 'electron-builder.local.cjs'))
const env = { ...process.env, NODE_ENV: 'production', CSC_IDENTITY_AUTO_DISCOVERY: 'false', USE_HARD_LINKS: 'false' }
for (const name of [
    'CSC_LINK', 'CSC_INSTALLER_LINK', 'CSC_NAME', 'CSC_INSTALLER_NAME',
    'CSC_KEY_PASSWORD', 'CSC_INSTALLER_KEY_PASSWORD',
    'VITE_DEV_SERVER_URL', 'VSCODE_DEBUG', 'VITEST', 'HEYNOTE_TESTS', 'HEYNOTE_TEST_USER_DATA_DIR',
]) delete env[name]

function run(command, args) {
    const result = spawnSync(command, args, { cwd: root, env, stdio: 'inherit' })
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status || 1)
}

// Validate the installed native binaries. Reuse Electron and ripgrep without
// downloading another runtime or building a universal binary.
const electronVersion = require('electron/package.json').version
if (readFileSync(path.join(config.electronDist, 'version'), 'utf8').trim() !== electronVersion) {
    throw new Error('The installed Electron runtime does not match its package. Run npm ci before building.')
}
run('lipo', ['-verify_arch', process.arch, path.join(config.electronDist, 'Electron.app/Contents/MacOS/Electron')])
const ripgrep = path.join(path.dirname(require.resolve('@vscode/ripgrep/package.json')), 'bin/rg')
run(ripgrep, ['--version'])
run('lipo', ['-verify_arch', process.arch, ripgrep])
console.log(`Building Heynote ${config.extraMetadata.version} (My Local), ${process.arch}`)
run(process.execPath, ['node_modules/vue-tsc/bin/vue-tsc.js', '--noEmit'])
run(process.execPath, ['node_modules/vite/bin/vite.js', 'build'])
run(process.execPath, ['node_modules/electron-builder/cli.js', '--config', 'electron-builder.local.cjs', '--mac', 'dmg', `--${process.arch}`, '--publish', 'never'])
