const path = require('node:path')
const { version } = require('./package.json')

const buildNumber = process.env.HEYNOTE_LOCAL_BUILD_NUMBER || '1'
if (!/^[1-9]\d*$/.test(buildNumber)) {
    throw new Error('HEYNOTE_LOCAL_BUILD_NUMBER must be a positive integer.')
}

module.exports = {
    extends: './electron-builder.json5',
    productName: 'Heynote',
    appId: 'com.heynote.app',
    extraMetadata: { version: `${version.split('-')[0]}-my-local.${buildNumber}` },
    electronDist: path.join(path.dirname(require.resolve('electron/package.json')), 'dist'),
    directories: { output: 'release/my-local/${version}' },
    publish: null,
    npmRebuild: false,
    mac: {
        target: [{ target: 'dmg', arch: [process.arch] }],
        identity: '-',
        notarize: false,
        publish: null,
        artifactName: '${productName}_My_Local_${version}_${arch}.${ext}',
    },
    dmg: {
        title: 'Heynote My Local ${version}',
        writeUpdateInfo: false,
    },
}
