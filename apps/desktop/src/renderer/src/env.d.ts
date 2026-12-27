/// <reference types="vite/client" />

/** Like `rootMargin`, but for scrolling boxes inside the page. Chromium has it, TypeScript not yet. */
interface IntersectionObserverInit {
  scrollMargin?: string
}
