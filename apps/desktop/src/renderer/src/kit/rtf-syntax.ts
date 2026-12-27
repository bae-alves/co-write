import { StreamLanguage } from '@codemirror/language'

/** Colours RTF for the source editor, so that the text stands out from its control words. */
export const rtfSyntax = StreamLanguage.define<null>({
  name: 'rtf',
  token(stream) {
    if (stream.match(/^\\'[\da-f]{2}/i)) return 'string'
    if (stream.match(/^\\([a-z]+-?\d* ?|[^a-z]|$)/i)) return 'keyword'
    if (stream.match(/^[{}]/)) return 'bracket'
    if (!stream.match(/^[^\\{}]+/)) stream.next()
    return null
  },
  languageData: { closeBrackets: { brackets: ['{'] } },
})
