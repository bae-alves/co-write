import { createDfaModel } from '@/kit/dfa'

export type Export =
  | { readonly tag: 'idle' }
  | { readonly tag: 'working' }
  /** For a moment after it ended. */
  | { readonly tag: 'told'; readonly notice: string; readonly failed: boolean }

/**
 *   idle ─► working ─► told ─► idle
 *             ▲  │       │
 *             │  └─► idle│ (cancelled)
 *             └──────────┘
 */
export const useExport = createDfaModel<Export>(
  { tag: 'idle' },
  { idle: ['working'], working: ['told', 'idle'], told: ['idle', 'working'] },
)
