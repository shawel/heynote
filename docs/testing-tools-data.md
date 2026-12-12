# Structured data tools: manual checks

Open the developer tools panel, choose the named tool, paste the input below, set any stated options, and run it. Confirm the output before inserting or replacing note text. `\n` and `\t` in table examples mean actual newlines and tabs unless an example is explicitly quoted JSON.

For editor integration, select text inside one block, open a tool, run it, and replace the selection. Undo once: the original selection content must return without changing surrounding blocks. Also run a tool with no selection and confirm its input is the current block. Invalid input must show an error while leaving notes unchanged. Copying or inserting a result must retain Unicode characters.

## JSON, YAML and delimited text

| Tool ID | Input and options | Expected result |
| --- | --- | --- |
| `json-format` | `{"a":90071992547409931234,"b":0.123456789012345678901}`; indent 2 | Multiline JSON. Both numeric literals retain every digit. |
| `json-minify` | The formatted result above | `{"a":90071992547409931234,"b":0.123456789012345678901}` |
| `json-validate` | `{"ok":true}`, then `{ok:true}` | First: `Valid JSON`. Second: visible syntax error. |
| `json-sort-keys` | `{"2":2,"10":10,"z":{"b":2,"a":1}}`; indent 0 | `{"10":10,"2":2,"z":{"a":1,"b":2}}` |
| `jsonpath` | `{"items":[{"id":1},{"id":2}]}`; path `$.items[*].id`, indent 0 | `[1,2]`. Also try `{"a":90071992547409931234}` with `$..*`: the only result is the exact number, with no implementation fields. Filters/expressions and parent/property-name operators are rejected. |
| `ndjson-to-json` | `{"x":1}\n{"x":2}`; indent 0 | `[{"x":1},{"x":2}]` |
| `json-to-ndjson` | `[{"x":1},{"x":2}]` | Two lines: `{"x":1}` and `{"x":2}`. A non-array input is rejected. |
| `yaml-to-json` | `integer: 90071992547409931234\ndecimal: 0.123456789012345678901`; indent 0 | `{"integer":90071992547409931234,"decimal":0.123456789012345678901}` |
| `json-to-yaml` | `{"n":90071992547409931234,"name":"001"}` | YAML with the exact integer and a string-valued `name`. Convert back to confirm type preservation. |
| `csv-to-json` | `id,name\n001,"Doe, Jane"` | An array with one object; `id` remains string `"001"`, name is `"Doe, Jane"`. |
| `json-to-csv` | `[{"id":1,"name":"Doe, Jane"}]`; include column names | `id,name\n1,"Doe, Jane"` |
| `csv-to-markdown` | `a,b\nx\|y,z` (the input cell contains a literal pipe, without a backslash) | A header/separator/data table; the pipe inside the data cell is escaped. |
| `tsv-to-json` | `a\tb\n1\t2`; first row contains column names | An array with one object containing string values `"1"` and `"2"`. |
| `json-to-tsv` | `[{"a":"1","b":"2"}]` | Header `a` and `b`, then values `1` and `2`, separated by tabs. |
| `tsv-to-markdown` | `a\tb\n1\t2` | A two-column Markdown table with one data row. |

CSV/TSV checks: try embedded quoted newlines, doubled quotes, an empty value, and a duplicate header. Valid quoted cells must survive. Duplicate headers or inconsistent field counts must fail. With the header option off, import creates arrays of rows. Export nested values as JSON text cells. Spreadsheet formula strings are retained as data; this tool does not execute them or silently change them.

YAML checks: duplicate mapping keys, non-string mapping keys, cyclic aliases, and `.nan`/`.inf` must fail. Simple aliases work with a bounded expansion count. YAML tags outside ordinary JSON-compatible data are not supported. JSON and YAML tools preserve number text rather than passing it through JavaScript floating-point conversion.

## URLs, numbers, time and colors

| Tool ID | Input and options | Expected result |
| --- | --- | --- |
| `url-parse` | `https://example.com:8443/path?a=1&a=2#top` | Components include hostname `example.com`, port `8443`, path `/path`, query `a: ["1","2"]`, and hash `#top`. |
| `query-to-json` | `?a=1&a=2&empty=&q=hello+world` | `a` is an array, `empty` is an empty string, and `q` is `hello world`. |
| `json-to-query` | `{"a":["1","2"],"q":"hello world"}` | `a=1&a=2&q=hello+world` |
| `number-base` | `18446744073709551615`; input base 10, output base 16 | `ffffffffffffffff`, with no lost low bits. `102` in base 2 fails. |
| `unix-time` | `0`; seconds; zone `Africa/Addis_Ababa` | ISO `1970-01-01T00:00:00.000Z`; local time contains `03:00:00`. |
| `color-convert` | `#000000`; output all | Hex/RGB/HSL/HSV representations, white contrasting text, contrast ratio 21. |

Query conversions preserve repeated keys through arrays, including keys such as `__proto__`. Nested query objects are rejected. URL parsing uses standard URL normalization. Numeric base conversion accepts signed integers in bases 2–36, never fractional numbers. Date conversion requires an explicit UTC offset for date-time strings; date-only strings mean midnight UTC. IANA time zones affect display; dates use millisecond precision. `2024-02-30`, an offset-free date-time, and an invalid time zone must fail. Color conversion clips to sRGB. HSV accepts `hsv(120, 100%, 100%)`; alpha is reported separately. Contrast calculation composites translucent colors over white and chooses black or white text.

## Formatting and minification

| Tool ID | Input and options | Expected result |
| --- | --- | --- |
| `sql-format` | `select id from users where id=1`; PostgreSQL; uppercase keywords | Formatted SQL with uppercase keywords. |
| `sql-minify` | `SELECT  'a  b' AS x -- comment\n FROM t` | `SELECT 'a  b' AS x FROM t`; spaces inside the string remain. |
| `xml-format` | `<root><a>1</a><b>2</b></root>` | Indented children on separate lines. |
| `xml-minify` | `<p>Hello <!--c--><b>world</b> !</p>`; remove comments | `<p>Hello <b>world</b> !</p>`; content whitespace survives. |
| `html-format` | `<div><span>Hello</span></div>` | Valid Prettier-formatted HTML. |
| `html-minify` | `<b>a</b>   <b>b</b><pre>a  b</pre><!--c-->` | Space between the two inline elements is retained as one space; the two spaces inside `pre` remain; comment removed. No document wrapper is added to a fragment. |
| `css-format` | `a{color:red}` | Multiline CSS with `color: red;`. |
| `css-minify` | `a b { width: calc(100% - 2px); color: red; }` | Compact CSS with the descendant selector `a b` and unchanged `calc(100% - 2px)`. |
| `scss-format` | `$x:red;.a{color:$x}` | Formatted SCSS retaining the variable. |
| `scss-minify` | `$x: red; .a { color: $x; &:hover { color: blue; } }` | Compact SCSS retaining `$x` and nested `&:hover`. |
| `less-format` | `@x:red;.a{color:@x}` | Formatted LESS retaining the variable. |
| `less-minify` | `@x: red; .a { color: @x; }` | Compact LESS retaining `@x`. |
| `javascript-minify` | `const text = "a  b";\nconsole.log(text);` | `const text="a  b";console.log(text);` |
| `javascript-format` | `const view=<div>Hello</div>` | `const view = <div>Hello</div>;` plus a trailing newline; JSX is supported and never executed. |
| `typescript-format` | `const value:number=1` | `const value: number = 1;` plus a trailing newline; TSX is also supported. |
| `markdown-format` | `#   Heading\n\n* one` | `# Heading\n\n- one\n` |
| `yaml-format` | `values: [one,two]\nn: 90071992547409931234` | `values: [one, two]\nn: 90071992547409931234\n`; numeric spelling is retained. |

SQL minification is lexical whitespace/comment compaction, not an optimizer or SQL validator. Select MySQL/MariaDB for `#` comments. Quoted strings, identifiers, PostgreSQL dollar quotes, and optimizer/executable comments are preserved. Unterminated strings/comments must fail. Formatting has a separate selected-dialect parser and reports unsupported syntax.

XML formatting preserves mixed content and `xml:space="preserve"` subtrees. XML compaction intentionally keeps all text whitespace, including indentation, because whitespace significance requires a schema. It can remove comments. Malformed XML, DTDs, and entity declarations fail. HTML minification preserves `pre`, `textarea`, `script`, and `style` bodies; it does not minify embedded languages or execute them. CSS-family minification is conservative whitespace compaction, not compilation, dead-code removal, or value optimization. Custom-property whitespace is preserved, including whitespace-only values such as `--empty: ;`, and arithmetic spaces inside `calc()` remain intact. JavaScript minification does not rename identifiers or execute input; switch ES module input on for module code.

## Markup, literal data and localization

| Tool ID | Input and options | Expected result |
| --- | --- | --- |
| `html-to-jsx` | `<label class="x" for="name" style="font-size: 12px">{name}<input disabled></label>` | `className`, `htmlFor`, style object with `fontSize`, escaped literal braces, and `disabled={true}`. |
| `svg-to-jsx` | `<svg viewBox="0 0 1 1"><path stroke-width="2"/></svg>` | Preserved `viewBox` and JSX `strokeWidth`. |
| `svg-to-css` | `<svg xmlns="http://www.w3.org/2000/svg"/>` | A `background-image` declaration containing an encoded SVG data URL. |
| `js-literal-to-json` | `{a:'hello',n:90071992547409931234,list:[true,null,-1,],}` | JSON with quoted keys, the exact integer, and the expected array. |
| `js-literal-to-php` | `{a:'hello',list:[true,null]}` | PHP array text with `'a' => 'hello'` and a nested array. |
| `json-to-php` | `{"name":"it's","ok":true}` | PHP array text with escaped apostrophe and boolean `true`. |
| `android-to-ios` | `<resources><string name="hello">Hello %1$s &amp; 世界</string></resources>` | `"hello" = "Hello %1$@ & 世界";` |
| `ios-to-android` | `"hello" = "Hello %1$@ & 世界";` | Android `resources` XML with `%1$s`, escaped ampersand, and intact Unicode. |

JSX conversion handles ordinary attributes, boolean attributes, SVG names, styles, comments, and literal braces. Multiple roots get a fragment. Inline event-handler source, script elements, and inline `!important` declarations produce explicit errors; React requires application code or stylesheet decisions for these. Conversion produces source text and does not run it.

JavaScript literal conversion parses an AST and only accepts literal data. Calls, methods, getters, spreads, computed properties, variables, sparse arrays, RegExp, and BigInt syntax fail. JSON numbers and numeric literal spelling remain exact in the generated text. PHP output is source text only: PHP runtime numeric range and integer/float interpretation are not emulated.

Localization conversion supports simple named strings and `%s` ↔ `%@` string placeholders with optional positional indexes. Escaped percent signs remain escaped. iOS comments and Unicode escapes are accepted. Android styled strings, plurals, and arrays fail visibly. This does not implement complete Android/iOS localization semantics, platform-specific format-width modifiers, or `.stringsdict` files. Review resource naming and whitespace conventions before adding results to an application.

## Geometry

| Tool ID | Input | Expected result |
| --- | --- | --- |
| `wkt-to-wkb` | `POINT (1 2)` | `0101000000000000000000F03F0000000000000040` |
| `wkb-to-wkt` | `0101000000000000000000F03F0000000000000040` | `POINT (1 2)` |

Also test `GEOMETRYCOLLECTION (POINT (1 2), LINESTRING (0 0, 1 1))` through both directions. Standard 2D Point, LineString, Polygon, MultiPoint, MultiLineString, MultiPolygon, and GeometryCollection are supported. WKB input may be big- or little-endian; output is little-endian. EWKB/SRID flags, Z/M dimensions, non-finite points, and empty geometries are rejected. This converts syntax, not coordinate reference systems or geometric validity. Truncated WKB or extra trailing bytes must fail rather than returning partial data.

## Automated checks

Run `npm run test:main -- --run tests/main/tools-data.test.js` for known-output tests covering precision, strict parsing, selectors, delimiter quoting, prototype-named keys, time zones, significant whitespace, non-executing literal parsing, and both endian forms of WKB. Browser worker checks should exercise every tool family in addition to these Node-based unit tests, since bundling and runtime environments differ.
