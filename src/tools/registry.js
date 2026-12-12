import { textTools } from './text-tools.js'
import { dataTools } from './data-tools.js'
import { inspectTools } from './inspect-tools.js'
import { jwtTools } from './jwt-tools.js'

export const tools = [...textTools, ...dataTools, ...inspectTools, ...jwtTools]
export const toolMap = new Map(tools.map(tool => [tool.id, tool]))
if (toolMap.size !== tools.length) throw new Error('Duplicate developer tool ID')

export function defaultOptions(tool) {
    return Object.fromEntries((tool.options || []).map(option => [option.key, option.default ?? '']))
}

// Suggestions never execute a tool or modify the clipboard.
export function suggestedTools(input) {
    const value = input.trim()
    const matches = []
    const add = pattern => tools.filter(tool => pattern.test(tool.id)).forEach(tool => matches.push(tool.id))
    if (/^[\[{]/.test(value)) add(/json-(format|validate|path)/)
    if (/^[\w-]+\.[\w-]+\.[\w-]*$/.test(value)) add(/^jwt-(decode|verify)$/)
    if (/^-?\d{10,13}$/.test(value)) add(/timestamp|unix/)
    if (/^https?:\/\//i.test(value)) add(/url-parse|parse-url/)
    if (/^#[\da-f]{3,8}$/i.test(value)) add(/color/)
    if (/^data:image\//i.test(value)) add(/image/)
    if (value.length >= 8 && /^[A-Za-z0-9+/]+={0,2}$/.test(value) && value.length % 4 === 0) add(/base64-decode/)
    if (/-----BEGIN CERTIFICATE-----/.test(value)) add(/certificate|x509/)
    return [...new Set(matches)].slice(0, 8)
}
