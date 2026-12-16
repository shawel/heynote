import { javascriptLanguage, jsxLanguage, typescriptLanguage, tsxLanguage } from '@codemirror/lang-javascript'
import { jsonLanguage } from '@codemirror/lang-json'
import { htmlLanguage } from '@codemirror/lang-html'
import { cssLanguage } from '@codemirror/lang-css'
import { pythonLanguage } from '@codemirror/lang-python'
import { StandardSQL } from '@codemirror/lang-sql'
import { markdownLanguage } from '@codemirror/lang-markdown'
import { xmlLanguage } from '@codemirror/lang-xml'
import { javaLanguage } from '@codemirror/lang-java'
import { cppLanguage } from '@codemirror/lang-cpp'
import { rustLanguage } from '@codemirror/lang-rust'
import { StreamLanguage } from '@codemirror/language'
import { yaml } from '@codemirror/legacy-modes/mode/yaml'

export const comparisonLanguages = [
    ['text', 'Plain text', []], ['javascript', 'JavaScript', javascriptLanguage],
    ['typescript', 'TypeScript', typescriptLanguage], ['jsx', 'JSX', jsxLanguage], ['tsx', 'TSX', tsxLanguage],
    ['json', 'JSON', jsonLanguage], ['html', 'HTML', htmlLanguage], ['css', 'CSS', cssLanguage],
    ['sql', 'SQL', StandardSQL.language], ['python', 'Python', pythonLanguage],
    ['markdown', 'Markdown', markdownLanguage], ['yaml', 'YAML', StreamLanguage.define(yaml)],
    ['xml', 'XML', xmlLanguage], ['java', 'Java', javaLanguage], ['cpp', 'C / C++', cppLanguage], ['rust', 'Rust', rustLanguage],
]

export function comparisonLanguage(token) {
    return comparisonLanguages.find(([name]) => name === token)?.[2] || []
}

export function filenameLanguage(name) {
    return ({ js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', jsx: 'jsx', tsx: 'tsx',
        json: 'json', html: 'html', htm: 'html', css: 'css', sql: 'sql', py: 'python', md: 'markdown',
        yml: 'yaml', yaml: 'yaml', xml: 'xml', java: 'java', c: 'cpp', h: 'cpp', cpp: 'cpp', rs: 'rust', txt: 'text',
    })[name.split('.').pop()?.toLowerCase()]
}
