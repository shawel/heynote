// Accept the raw package version and the human-readable version shown in About.
export function isLocalBuildVersion(version) {
    return /^\d+\.\d+\.\d+-my-local(?:[.+-]|(?: \(My Local\))?$)/.test(String(version ?? '').trim())
}
