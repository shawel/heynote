import { toolMap, defaultOptions } from './registry.js'

const LIMIT = 2 * 1024 * 1024
self.onmessage = async ({ data }) => {
    try {
        const tool = toolMap.get(data.id)
        if (!tool) throw new Error('Unknown developer tool')
        if (!Array.isArray(data.inputs) || data.inputs.length > 100) throw new Error('Select at most 100 ranges')
        if (JSON.stringify(data).length > LIMIT) throw new Error('Input is limited to 2 MB per run')
        const results = []
        for (const input of data.inputs) {
            const value = await tool.run(input, { ...defaultOptions(tool), ...data.options })
            const result = typeof value === 'string' ? { text: value } : value
            if (!result || typeof result.text !== 'string') throw new Error('The tool did not return text')
            results.push(result)
            if (JSON.stringify(results).length > LIMIT * 4) throw new Error('Output exceeds the 8 MB limit')
        }
        self.postMessage({ results })
    } catch (error) {
        self.postMessage({ error: error.message || String(error) })
    }
}
