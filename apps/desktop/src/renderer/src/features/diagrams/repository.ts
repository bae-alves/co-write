import type { DiagramKind } from '@co-write/shared'
import type { Drawing } from '@/kit/diagrams'
import type { MermaidConfig } from 'mermaid'
import { lazy } from '@/kit/lazy'
import { plantUmlError } from '@/kit/plantuml'
import { svgDataUrl } from '@/kit/svg'
import type { Theme } from '@/kit/themes'

export interface DiagramRepository {
  /** Draws a diagram, for paper if there is no theme. Rejects with what is wrong with it, for its author to read. */
  render(kind: DiagramKind, source: string, theme: Theme | null): Promise<Drawing>
}

const mermaid = lazy(async () => (await import('mermaid')).default)

/**
 * Images don't see the styles of the page, so the colors are handed to the engine. Its own `neutral`
 * is made for paper.
 */
const mermaidTheme = (theme: Theme | null): MermaidConfig => {
  if (!theme) return { theme: 'neutral' }
  const { dark, colors } = theme
  return {
    theme: 'base',
    themeVariables: {
      darkMode: dark,
      background: colors.background,
      textColor: colors.foreground,
      lineColor: colors['subtle-foreground'],
      primaryColor: colors.raised,
      primaryTextColor: colors.foreground,
      primaryBorderColor: colors.primary,
      secondaryColor: colors.surface,
      tertiaryColor: colors.surface,
      edgeLabelBackground: colors.background,
      noteBkgColor: colors.surface,
      noteTextColor: colors.foreground,
      noteBorderColor: colors.warning,
    },
  }
}

async function renderMermaid(source: string, theme: Theme | null): Promise<Drawing> {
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

async function renderPlantUml(source: string, theme: Theme | null): Promise<Drawing> {
  const { renderToString } = await plantUml()
  const svg = await new Promise<string>((resolve, reject) =>
    renderToString(
      source.split('\n'),
      resolve,
      (error) => reject(new Error(String(error).replace(/^[\w.]+Exception: /, ''))),
      { dark: theme?.dark ?? false, maxSvgSize: 0 },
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
  render: (kind, source, theme) =>
    kind === 'mermaid' ? renderMermaid(source, theme) : renderPlantUml(source, theme),
}
