import { app, ipcMain } from "electron"
import CONFIG from "../config"
import { isLocalBuildVersion } from '../../shared-utils/local-build.js'

export function getVersionString() {
    let versionString = app.getVersion()
    if (isLocalBuildVersion(versionString)) return `${versionString} (My Local)`
    if (CONFIG.get("settings.allowBetaVersions")) {
        versionString += " (beta channel)"
    }
    return versionString
}

ipcMain.handle("getVersion", () => getVersionString())
