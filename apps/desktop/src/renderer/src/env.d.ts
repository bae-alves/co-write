/// <reference types="vite/client" />

/** Like `rootMargin`, but for scrolling boxes inside the page. Chromium has it, TypeScript not yet. */
interface IntersectionObserverInit {
  scrollMargin?: string
}

declare module '@plantuml/core' {
  /** Draws one diagram after the other. Calls exactly one of the two functions, once. */
  export function renderToString(
    lines: readonly string[],
    onSuccess: (svg: string) => void,
    onError: (error: unknown) => void,
    options?: { readonly dark?: boolean; /** 0 for no limit */ readonly maxSvgSize?: number },
  ): void
}
declare module 'pdfjs-dist/build/pdf.worker.min.mjs'
declare module '@plantuml/core/themes.js'
declare module '@plantuml/core/emoji.js'
declare module '@plantuml/core/openiconic.js'

interface Window {
  /** How PlantUML gets the parts it doesn't load at first, by file name. */
  PLANTUML_STDLIB_LOADER?: (
    name: string,
    done: () => void,
    failed: (reason: string) => void,
  ) => void
}
