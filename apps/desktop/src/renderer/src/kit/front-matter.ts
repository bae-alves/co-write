import type { Element, ElementContent } from 'hast'

const FIELD = /^([^\s#:-][^:]*):(?:\s+(.*))?$/
const BLOCK_TEXT = /^[|>][-+\d]*$/

/** The `key: value` pairs of YAML that is nothing but those; null if there is more to it. */
export function flatFields(yaml: string): [key: string, value: string][] | null {
  const fields: [string, string][] = []
  for (const line of yaml.split(/\r?\n/)) {
    if (line.trim() === '' || line.startsWith('#')) continue
    const [, key, raw = ''] = FIELD.exec(line) ?? []
    const value = raw.trim()
    if (key === undefined || BLOCK_TEXT.test(value)) return null
    fields.push([key.trim(), value.replace(/^(["'])(.*)\1$/, '$2')])
  }
  return fields.length > 0 ? fields : null
}

const element = (tagName: string, children: ElementContent[]): Element => ({
  type: 'element',
  tagName,
  properties: {},
  children,
})
const text = (value: string): ElementContent => ({ type: 'text', value })

/** Front matter as a compact table, or as the YAML it is when a table can't show it. */
export function frontMatterElement(yaml: string): Element | null {
  if (yaml.trim() === '') return null
  const fields = flatFields(yaml)
  if (!fields) {
    const code: Element = {
      ...element('code', [text(`${yaml}\n`)]),
      properties: { className: ['language-yaml'] },
    }
    return { ...element('pre', [code]), properties: { className: ['front-matter'] } }
  }
  const rows = fields.map(([key, value]) =>
    element('tr', [element('th', [text(key)]), element('td', [text(value)])]),
  )
  return {
    ...element('table', [element('tbody', rows)]),
    properties: { className: ['front-matter'] },
  }
}
