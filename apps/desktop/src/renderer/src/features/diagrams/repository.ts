import type { DiagramKind } from '@co-write/shared'
import type { DiagramTheme, Drawing } from '@/kit/diagrams'
import type { MermaidConfig } from 'mermaid'
import { plantUmlError } from '@/kit/plantuml'
import { svgDataUrl } from '@/kit/svg'

export interface DiagramRepository {
  /** Draws a diagram, for the screen unless told otherwise. Rejects with what is wrong with it, for its author to read. */
  render(kind: DiagramKind, source: string, theme?: DiagramTheme): Promise<Drawing>
}

/** The engines are large, so each is loaded with the first diagram that needs it. */
function lazy<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | null = null
  return () => (loading ??= load())
}

/** Images don't see the styles of the page, so the colors are handed to the engine. */
const color = (token: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(`--${token}`).trim()

const mermaid = lazy(async () => (await import('mermaid')).default)

/** Mermaid's own `neutral` is made for paper. */
const mermaidTheme = (theme: DiagramTheme): MermaidConfig => {
  if (theme === 'light') return { theme: 'neutral' }
  return {
    theme: 'base',
    themeVariables: {
      darkMode: true,
      background: color('background'),
      textColor: color('foreground'),
      lineColor: color('subtle-foreground'),
      primaryColor: color('raised'),
      primaryTextColor: color('foreground'),
      primaryBorderColor: color('primary'),
      secondaryColor: color('surface'),
      tertiaryColor: color('surface'),
      edgeLabelBackground: color('background'),
      noteBkgColor: color('surface'),
      noteTextColor: color('foreground'),
      noteBorderColor: color('warning'),
    },
  }
}

async function renderMermaid(source: string, theme: DiagramTheme): Promise<Drawing> {
  const engine = await mermaid()
  engine.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    fontFamily: 'sans-serif',
    ...mermaidTheme(theme),
  })
  try {
    const { svg, width, height } = await engine.render('diagram', source)
    // An image can't be as wide as the page it doesn't know.
    const sized = svg.replace(/ width="100%"/, ` width="${width}" height="${height}"`)
    return { url: svgDataUrl(sized)!, width, height }
  } catch (error) {
    const { line, shortMessage } = error as { line?: number; shortMessage?: string }
    throw line && shortMessage ? new Error(`Line ${line}: ${shortMessage}`) : error
  }
}

const plantUml = lazy(async () => {
  // Drawn with the engine's own layout: Graphviz is WebAssembly, which the CSP rules out.
  const extras: Readonly<Record<string, () => Promise<unknown>>> = {
    'themes.js': () => import('@plantuml/core/themes.js'),
    'emoji.js': () => import('@plantuml/core/emoji.js'),
    'openiconic.js': () => import('@plantuml/core/openiconic.js'),
  }
  // What it doesn't have it would load as scripts from next to the page.
  window.PLANTUML_STDLIB_LOADER = (name, done, failed) => {
    const load = extras[name]
    if (!load) return failed(`${name} is not included`)
    load().then(done, (error: unknown) => failed(String(error)))
  }
  return import('@plantuml/core')
})

async function renderPlantUml(source: string, theme: DiagramTheme): Promise<Drawing> {
  const { renderToString } = await plantUml()
  const svg = await new Promise<string>((resolve, reject) =>
    renderToString(
      source.split('\n'),
      resolve,
      (error) => reject(new Error(String(error).replace(/^[\w.]+Exception: /, ''))),
      { dark: theme === 'dark', maxSvgSize: 0 },
    ),
  )
  const { documentElement } = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const texts = [...documentElement.querySelectorAll('text')].map((text) => text.textContent.trim())
  const error = plantUmlError(texts.filter(Boolean))
  if (error) throw new Error(error)
  return {
    url: svgDataUrl(svg)!,
    width: Number(documentElement.getAttribute('width')),
    height: Number(documentElement.getAttribute('height')),
  }
}

export const diagramRepository: DiagramRepository = {
  render: (kind, source, theme = 'dark') =>
    kind === 'mermaid' ? renderMermaid(source, theme) : renderPlantUml(source, theme),
}
