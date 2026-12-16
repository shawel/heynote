import { compare, exportPatch } from './engine.js'

self.onmessage = async ({ data }) => {
    try {
        const result = data.action === 'patch'
            ? exportPatch(data.left, data.right, data.leftName, data.rightName)
            : await compare(data.options)
        self.postMessage({ result })
    } catch (error) { self.postMessage({ error: error.message || String(error) }) }
}
