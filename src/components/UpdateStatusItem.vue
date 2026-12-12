<script>
    import { isLocalBuildVersion } from '../../shared-utils/local-build.js'

    export default {
        props: [
            "autoUpdate",
            "allowBetaVersions",
        ],
        
        data() {
            return {
                versionResolved: false,
                isLocalBuild: false,
                disposed: false,
                updateAvailable: false,
                updateDownloaded: false,
                downloading: false,
                checkingForUpdate: false,
                updateProgress: {
                    percent: 0.0,
                    transferred: 0.0,
                    total: 0.0,
                    bytesPerSecond: 0.0,
                },
                checkForUpdateIntervalId: null,
            }
        },

        async mounted() {
            window.heynote.autoUpdate.callbacks({
                updateAvailable: (info) => {
                    if (this.isLocalBuild) return
                    //console.log("updateAvailable", info)
                    this.checkingForUpdate = false
                    this.updateAvailable = true
                    this.currentVersion = info.currentVersion
                    this.version = info.version
                },
                updateNotAvailable: () => {
                    //console.log("updateNotAvailable")
                    this.checkingForUpdate = false
                },
                updateDownloaded: () => {
                    if (this.isLocalBuild) return
                    //console.log("updateDownloaded")
                    this.updateDownloaded = true
                    this.downloading = false
                },
                updateError: (error) => {
                    console.log("Update error", error)
                    this.checkingForUpdate = false
                    this.downloading = false
                },
                updateDownloadProgress: (progress) => {
                    if (this.isLocalBuild) return
                    //console.log("updateDownloadProgress", progress)
                    this.downloading = true
                    this.updateProgress = progress
                }
            })
            try {
                const version = await window.heynote.getVersion()
                if (this.disposed) return
                this.isLocalBuild = isLocalBuildVersion(version)
                this.versionResolved = true
                this.configureUpdateTimer()
            } catch {
                // The main-process guard also prevents updates in local builds.
                // Do not start checks until the running version is known.
            }
        },

        beforeUnmount() {
            this.disposed = true
            if (this.checkForUpdateIntervalId) {
                clearInterval(this.checkForUpdateIntervalId)
            }
        },

        watch: {
            autoUpdate: {
                immediate: true,
                handler() {
                    this.configureUpdateTimer()
                },
            },

            allowBetaVersions(newValue) {
                this.checkForUpdate()
            },
        },

        computed: {
            statusText() {
                if (this.isLocalBuild) {
                    return 'My Local'
                } else if (this.downloading) {
                    return "Downloading update… " + this.updateProgress.percent.toFixed(0) + "%"
                } else if (this.updateDownloaded) {
                    return "Update & Restart"
                } else if (this.updateAvailable) {
                    return "New version available!"
                } else {
                    return ""
                }
            },

            statusTitle() {
                if (this.isLocalBuild) {
                    return 'My Local build — install a new local DMG to update'
                } else if (this.downloading) {
                    return ""
                } else if (this.updateDownloaded) {
                    return "Click to restart and update Heynote"
                } else if (this.updateAvailable) {
                    return "Update to version " + this.version + " (current version: " + this.currentVersion + ")"
                } else {
                    return "Check for updates"
                }
            },

            className() {
                return "status-block update-status-block" + 
                    (!this.downloading && !this.isLocalBuild && this.versionResolved ? " clickable" : "") +
                    (this.statusText === "" ? " empty" : "")
            },

            iconClassName() {
                if (this.isLocalBuild) {
                    return 'icon-update'
                } else if (this.checkingForUpdate) {
                    return "icon-update spinning"
                } else if (this.downloading) {
                    return "icon-update spinning"
                } else if (this.updateDownloaded) {
                    return "icon-update icon-download "
                } else if (this.updateAvailable) {
                    return "icon-update icon-download"
                } else {
                    return "icon-update"
                }
            },
        },

        methods: {
            configureUpdateTimer() {
                if (this.checkForUpdateIntervalId) clearInterval(this.checkForUpdateIntervalId)
                this.checkForUpdateIntervalId = null
                if (!this.versionResolved || this.isLocalBuild || !this.autoUpdate) return
                this.checkForUpdate()
                this.checkForUpdateIntervalId = setInterval(() => this.checkForUpdate(), 1000 * 3600 * 8)
            },

            onClick() {
                if (this.isLocalBuild || !this.versionResolved || this.downloading || this.checkingForUpdate) {
                    return
                } else if (this.updateDownloaded) {
                    window.heynote.autoUpdate.installAndRestart()
                } else if (this.updateAvailable) {
                    this.downloading = true
                    window.heynote.autoUpdate.startDownload()
                } else {
                    this.checkForUpdate()
                }
            },

            checkForUpdate() {
                if (this.isLocalBuild || !this.versionResolved) return
                this.updateAvailable = false
                this.checkingForUpdate = true
                window.heynote.autoUpdate.checkForUpdates()
            }
        },
        
    }
</script>

<template>
    <div :class="className" @click="onClick" :title="statusTitle">
        <span :class="iconClassName"></span>
        {{  statusText }}
    </div>
</template>

<style scoped lang="sass">
    @keyframes spin
        from
            transform: rotate(0deg)
        to
            transform: rotate(360deg)
    
    .status .status-block.update-status-block
        position: relative
        padding-left: 28px
        &.empty
            padding-left: 24px

        .icon-update
            display: block
            position: absolute
            left: 10px
            top: 4px
            width: 14px
            height: 14px
            +dark-mode
                opacity: 0.9
            background-size: 14px
            background-repeat: no-repeat
            background-position: center center
            background-image: url("@/assets/icons/update.svg")
            animation-name: spin
            animation-duration: 2000ms
            animation-iteration-count: infinite
            animation-timing-function: linear
            animation-play-state: paused
            &.icon-download
                background-image: url("@/assets/icons/download.svg")
                width: 16px
                height: 16px
                background-size: 16px
                top: 3px
                animation: none
            &.spinning
                animation-play-state: running
                
</style>
