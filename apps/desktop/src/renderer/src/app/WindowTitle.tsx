import { useDocument, type DocumentState } from '@/features/document/model'
import { useProject, type Project } from '@/features/project/model'

/** `● notes.md — folder — co-write`; the dot marks unsaved changes. */
export function windowTitle(document: DocumentState, project: Project): string {
  const folder = project.tag === 'open' ? project.name : null
  if (document.tag === 'empty') return [folder, 'co-write'].filter(Boolean).join(' — ')
  const dirty = document.tag === 'local' && document.dirty
  const place = document.ref.kind === 'remote' ? 'Shared' : folder
  return [`${dirty ? '● ' : ''}${document.title}`, place, 'co-write'].filter(Boolean).join(' — ')
}

/** The native window follows the page's title. React hoists it into the document head. */
export function WindowTitle() {
  const document = useDocument((s) => s.state)
  const project = useProject((s) => s.state)
  return <title>{windowTitle(document, project)}</title>
}
