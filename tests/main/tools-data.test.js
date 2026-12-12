import { describe, expect, test } from 'vitest'
import { dataTools } from '../../src/tools/data-tools.js'

async function run(id, input, options = {}) {
    const tool = dataTools.find(tool => tool.id === id)
    if (!tool) throw new Error(`Missing tool: ${id}`)
    const defaults = Object.fromEntries(tool.options.map(option => [option.key, option.default]))
    const result = await tool.run(input, { ...defaults, ...options })
    return typeof result === 'string' ? result : result.text
}

describe('JSON and YAML preserve data', () => {
    test('keeps unsafe integers and high-precision decimals verbatim', async () => {
        const input = '{"z":90071992547409931234,"a":0.123456789012345678901}'
        expect(await run('json-minify', input)).toBe(input)
        expect(await run('json-sort-keys', input, { indent: 0 })).toBe('{"a":0.123456789012345678901,"z":90071992547409931234}')
        expect(await run('json-sort-keys', '{"2":2,"10":10}', { indent: 0 })).toBe('{"10":10,"2":2}')
    })
    test('strict syntax and validation output', async () => {
        expect(await run('json-validate', '{"ok":true}')).toBe('Valid JSON')
        await expect(run('json-format', '{x:1}')).rejects.toThrow()
        expect(await run('json-sort-keys', '{"value":"text","isLosslessNumber":true}', { indent: 0 })).toBe('{"isLosslessNumber":true,"value":"text"}')
    })
    test('JSONPath selection and expression rejection', async () => {
        expect(await run('jsonpath', '{"items":[{"id":1},{"id":2}]}', { path: '$.items[*].id', indent: 0 })).toBe('[1,2]')
        await expect(run('jsonpath', '[]', { path: '$[?(@.id>1)]' })).rejects.toThrow('disabled')
    })
    test('JSONPath treats exact numbers as atomic leaves under recursive selectors', async () => {
        expect(await run('jsonpath', '{"a":90071992547409931234}', { path: '$..*', indent: 0 })).toBe('[90071992547409931234]')
        expect(await run('jsonpath', '{"a":90071992547409931234}', { path: '$..value', indent: 0 })).toBe('[]')
        expect(await run('jsonpath', '{"items":[0.123456789012345678901,{"n":90071992547409931234}]}', { path: '$.items[0:2]', indent: 0 })).toBe('[0.123456789012345678901,{"n":90071992547409931234}]')
        expect(await run('jsonpath', '90071992547409931234', { path: '$', indent: 0 })).toBe('[90071992547409931234]')
        expect(await run('jsonpath', 'false', { path: '$', indent: 0 })).toBe('[false]')
        expect(await run('jsonpath', 'null', { path: '$', indent: 0 })).toBe('[null]')
        expect(await run('jsonpath', '{"a/b~c":90071992547409931234}', { path: "$['a/b~c']", indent: 0 })).toBe('[90071992547409931234]')
        expect(await run('jsonpath', '{"value":"user data","isLosslessNumber":true}', { path: '$..*', indent: 0 })).toBe('["user data",true]')
        await expect(run('jsonpath', '{"a":1}', { path: '$.a~' })).rejects.toThrow('property-name')
    })
    test('NDJSON conversion', async () => {
        expect(await run('ndjson-to-json', '{"x":1}\n\n{"x":2}', { indent: 0 })).toBe('[{"x":1},{"x":2}]')
        expect(await run('json-to-ndjson', '[{"x":1},{"x":2}]')).toBe('{"x":1}\n{"x":2}')
        await expect(run('json-to-ndjson', '{}')).rejects.toThrow('array')
    })
    test('YAML numeric precision in both directions', async () => {
        expect(await run('yaml-to-json', 'integer: 90071992547409931234\ndecimal: 0.123456789012345678901\n', { indent: 0 })).toBe('{"integer":90071992547409931234,"decimal":0.123456789012345678901}')
        const yaml = await run('json-to-yaml', '{"n":90071992547409931234,"d":0.123456789012345678901}')
        expect(yaml).toContain('90071992547409931234')
        expect(yaml).toContain('0.123456789012345678901')
        expect(await run('yaml-to-json', yaml, { indent: 0 })).toBe('{"n":90071992547409931234,"d":0.123456789012345678901}')
        expect(await run('yaml-to-json', 'a: +.123456789012345678901\nb: 001.123456789012345678901', { indent: 0 })).toBe('{"a":0.123456789012345678901,"b":1.123456789012345678901}')
    })
    test('YAML aliases and unsafe structures', async () => {
        expect(await run('yaml-to-json', 'a: &items [1, 2]\nb: *items', { indent: 0 })).toBe('{"a":[1,2],"b":[1,2]}')
        await expect(run('yaml-to-json', 'a: &a [*a]')).rejects.toThrow('Cyclic')
        await expect(run('yaml-to-json', 'a: 1\na: 2')).rejects.toThrow()
        await expect(run('yaml-to-json', '1: x')).rejects.toThrow('keys must be strings')
        await expect(run('yaml-to-json', 'x: .nan')).rejects.toThrow('NaN')
        await expect(run('yaml-to-json', 'x: !unknown value')).rejects.toThrow()
    })
})

describe('CSV, query strings and bases', () => {
    test('CSV quoting, multiline fields, string types and prototype keys', async () => {
        const output = JSON.parse(await run('csv-to-json', 'id,note,__proto__\n001,"hello,\nworld",safe'))
        expect(output).toEqual([{ id: '001', note: 'hello,\nworld', ['__proto__']: 'safe' }])
        await expect(run('csv-to-json', 'a,a\n1,2')).rejects.toThrow('unique')
        await expect(run('csv-to-json', 'a,b\n1,2,3')).rejects.toThrow('expected 2')
    })
    test('JSON exports exact values and union of record keys', async () => {
        expect(await run('json-to-csv', '[{"id":90071992547409931234,"name":"a,b"},{"name":"Bob","extra":"x"}]')).toBe('id,name,extra\n90071992547409931234,"a,b",\n,Bob,x')
        expect(await run('tsv-to-json', 'a\tb\n1\t2', { header: false, indent: 0 })).toBe('[["a","b"],["1","2"]]')
    })
    test('Markdown escaping', async () => {
        expect(await run('csv-to-markdown', 'a,b\nx|y,z')).toBe('| a | b |\n| --- | --- |\n| x\\|y | z |')
    })
    test('repeated query keys and encoding', async () => {
        expect(JSON.parse(await run('query-to-json', '?a=1&a=2&empty=&q=hello+world&__proto__=safe'))).toEqual({ a: ['1', '2'], empty: '', q: 'hello world', ['__proto__']: 'safe' })
        expect(await run('json-to-query', '{"a":["1","2"],"q":"hello world"}')).toBe('a=1&a=2&q=hello+world')
        await expect(run('json-to-query', '{"a":{"b":1}}')).rejects.toThrow('scalars')
    })
    test('URL inspection', async () => {
        const output = JSON.parse(await run('url-parse', 'https://example.com:8443/path?a=1&a=2#top'))
        expect(output.hostname).toBe('example.com')
        expect(output.query.a).toEqual(['1', '2'])
        expect(output.port).toBe('8443')
    })
    test('exact arbitrary integer conversion', async () => {
        expect(await run('number-base', '18446744073709551615')).toBe('ffffffffffffffff')
        expect(await run('number-base', '-FF', { from: 16, to: 10 })).toBe('-255')
        await expect(run('number-base', '102', { from: 2 })).rejects.toThrow('Invalid digit')
    })
})

describe('Dates and colors', () => {
    test('timestamp conversion with explicit timezone', async () => {
        const output = JSON.parse(await run('unix-time', '0', { timezone: 'Africa/Addis_Ababa' }))
        expect(output.iso).toBe('1970-01-01T00:00:00.000Z')
        expect(output.local).toContain('03:00:00')
        expect(JSON.parse(await run('unix-time', '2024-01-01T03:00:00+03:00')).iso).toBe('2024-01-01T00:00:00.000Z')
        await expect(run('unix-time', '2024-02-30')).rejects.toThrow('Invalid calendar')
        await expect(run('unix-time', '2024-01-01T03:00:00')).rejects.toThrow('explicit UTC offset')
        await expect(run('unix-time', '0', { timezone: 'Invalid/Zone' })).rejects.toThrow('IANA')
    })
    test('color conversions and contrast selection', async () => {
        expect(await run('color-convert', 'rgb(255, 0, 0)', { format: 'hex' })).toMatch(/^#f(?:00|f0000)$/i)
        const result = JSON.parse(await run('color-convert', '#000000'))
        expect(result.contrastingText).toBe('#ffffff')
        expect(result.contrastRatio).toBe(21)
        expect(await run('color-convert', 'hsv(120, 100%, 100%)', { format: 'hex' })).toMatch(/^#(?:0f0|00ff00)$/i)
    })
})

describe('Formatting preserves significant contents', () => {
    test('SQL dialect and quoted whitespace', async () => {
        expect(await run('sql-format', 'select id from users where id=1', { keywordCase: 'upper' })).toContain('SELECT')
        expect(await run('sql-minify', "SELECT  'a  b'  AS x -- comment\n FROM t /* c */ WHERE y = $$a  b$$;")).toBe("SELECT 'a  b' AS x FROM t WHERE y = $$a  b$$;")
        expect(await run('sql-minify', 'SELECT /*+ HINT */ x FROM t')).toContain('/*+ HINT */')
        expect(await run('sql-minify', 'SELECT x # ignored\nFROM t', { dialect: 'mysql' })).toBe('SELECT x FROM t')
        await expect(run('sql-minify', "SELECT 'oops")).rejects.toThrow('Unclosed')
    })
    test('XML mixed content and preserved whitespace', async () => {
        expect(await run('xml-format', '<p>Hello <b>world</b> !</p>')).toBe('<p>Hello <b>world</b> !</p>')
        expect(await run('xml-format', '<root><a>1</a><b>2</b></root>')).toBe('<root>\n  <a>1</a>\n  <b>2</b>\n</root>')
        expect(await run('xml-minify', '<r xml:space="preserve"> a  <!--x--> b </r>')).toBe('<r xml:space="preserve"> a   b </r>')
        await expect(run('xml-format', '<!DOCTYPE a><a/>')).rejects.toThrow('DTD')
        await expect(run('xml-format', '<a><b></a>')).rejects.toThrow()
    })
    test('CSS calc and descendant selector spacing', async () => {
        const output = await run('css-minify', 'a b { width: calc(100% - 2px); color: red; }')
        expect(output).toContain('a b{')
        expect(output).toContain('calc(100% - 2px)')
        expect(output).not.toContain(' color:')
    })
    test('CSS custom property tokens and calculations keep significant spaces', async () => {
        const output = await run('css-minify', ':root { --gap: calc(1px + 2px); --pair: a  b; --quoted: "a  b"; --empty: ; } .item { width: calc(100% - var(--gap)); }')
        expect(output).toContain('--gap: calc(1px + 2px)')
        expect(output).toContain('--pair: a  b')
        expect(output).toContain('--quoted: "a  b"')
        expect(output).toContain('--empty: ;')
        expect(output).toContain('calc(100% - var(--gap))')
    })
    test('SCSS and LESS preserve variables and interpolation', async () => {
        expect(await run('scss-minify', '$x: red; .a { color: $x; &:hover { color: blue; } }')).toContain('color:$x')
        expect(await run('less-minify', '@x: red; .a { color: @x; }')).toContain('color:@x')
        expect(await run('scss-format', '$x:red;.a{color:$x}')).toContain('$x: red;')
    })
    test('JS minifier parses without executing and keeps string value', async () => {
        expect(await run('javascript-minify', 'const text = "a  b";\nconsole.log(text);')).toBe('const text="a  b";console.log(text);')
        await expect(run('javascript-minify', 'const =')).rejects.toThrow()
    })
    test('HTML text spacing and preformatted contents', async () => {
        const output = await run('html-minify', '<!doctype html><html><body><b>a</b>   <b>b</b><pre>a  b\n c</pre><!--gone--></body></html>')
        expect(output).toContain('<b>a</b> <b>b</b>')
        expect(output).toContain('<pre>a  b\n c</pre>')
        expect(output).not.toContain('gone')
    })
})

describe('Code and markup conversion', () => {
    test('HTML to JSX maps attributes, escapes braces and converts inline styles', async () => {
        const output = await run('html-to-jsx', '<label class="x" for="name" style="font-size: 12px">{name}<input tabindex="1"></label>')
        expect(output).toContain('className="x"')
        expect(output).toContain('htmlFor="name"')
        expect(output).toContain('style={{"fontSize":"12px"}}')
        expect(output).toContain('&#123;name&#125;')
        expect(output).toContain('tabIndex="1"')
        expect(await run('html-to-jsx', '<input disabled title="a&quot;b &amp; c">')).toBe('<input disabled={true} title="a&quot;b &amp; c" />')
        expect(await run('html-to-jsx', 'Hello {world}')).toBe('<>Hello &#123;world&#125;</>')
        await expect(run('html-to-jsx', '<a onclick="alert(1)">x</a>')).rejects.toThrow('event handlers')
    })
    test('SVG JSX and CSS encoding', async () => {
        expect(await run('svg-to-jsx', '<svg viewBox="0 0 1 1"><path stroke-width="2"/></svg>')).toContain('strokeWidth="2"')
        expect(await run('svg-to-css', '<svg xmlns="http://www.w3.org/2000/svg"/>')).toContain('data:image/svg+xml,%3Csvg')
    })
    test('JS literal conversion is exact and never evaluates code', async () => {
        expect(await run('js-literal-to-json', "{a:'hello', n:90071992547409931234, hex:0xff, list:[true,null,-1,],}")).toBe('{\n  "a": "hello",\n  "n": 90071992547409931234,\n  "hex": 255,\n  "list": [\n    true,\n    null,\n    -1\n  ]\n}')
        await expect(run('js-literal-to-json', '{x: alert(1)}')).rejects.toThrow('CallExpression')
        await expect(run('js-literal-to-json', '{get x(){return 1}}')).rejects.toThrow('literal object')
        await expect(run('js-literal-to-json', '{["x"]:1}')).rejects.toThrow('computed')
    })
    test('PHP literals escape content', async () => {
        expect(await run('json-to-php', '{"x":"it\u0027s", "ok":true}')).toBe("[\n  'x' => 'it\\'s',\n  'ok' => true\n]")
    })
    test('Android and iOS resources preserve Unicode and convert placeholders', async () => {
        expect(await run('android-to-ios', '<resources><string name="hello">Hello %1$s &amp; 世界</string></resources>')).toBe('"hello" = "Hello %1$@ & 世界";')
        expect(await run('ios-to-android', '/* c */ "hello" = "Hello %1$@ & 世界";')).toBe('<resources>\n  <string name="hello">Hello %1$s &amp; 世界</string>\n</resources>')
        expect(await run('android-to-ios', '<resources><string name="hello">%%s %s \\u4e16</string></resources>')).toBe('"hello" = "%%s %@ 世";')
        await expect(run('android-to-ios', '<resources><plurals name="n"/></resources>')).rejects.toThrow('plurals')
    })
})

describe('WKB and WKT', () => {
    const point = '0101000000000000000000F03F0000000000000040'
    test('known point encoding and decoding', async () => {
        expect(await run('wkt-to-wkb', 'POINT (1 2)')).toBe(point)
        expect(await run('wkb-to-wkt', point)).toBe('POINT (1 2)')
        expect(await run('wkb-to-wkt', '00000000013FF00000000000004000000000000000')).toBe('POINT (1 2)')
    })
    test('collections and polygons round trip', async () => {
        const value = 'GEOMETRYCOLLECTION (POINT (1 2), LINESTRING (0 0, 1 1), POLYGON ((0 0, 1 0, 1 1, 0 0)))'
        const wkb = await run('wkt-to-wkb', value)
        expect(await run('wkb-to-wkt', wkb)).toBe(value)
    })
    test('truncated, malformed and unsupported variants fail visibly', async () => {
        await expect(run('wkb-to-wkt', '0101')).rejects.toThrow('Truncated')
        await expect(run('wkb-to-wkt', point + '00')).rejects.toThrow('Unexpected bytes')
        await expect(run('wkb-to-wkt', '010200000000000000')).rejects.toThrow('Empty geometries')
        await expect(run('wkt-to-wkb', 'POINT Z (1 2 3)')).rejects.toThrow('2D')
    })
})
