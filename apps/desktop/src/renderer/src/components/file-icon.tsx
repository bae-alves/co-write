import { fileKind, isImage } from '@co-write/shared'
import { BookOpenText, FileImage, FileText } from 'lucide-react'

/** What sort of file `path` is. */
export function FileIcon({ path }: { path: string }) {
  const kind = fileKind(path)
  const Icon = isImage(kind) ? FileImage : kind === 'pdf' ? BookOpenText : FileText
  return <Icon className="text-muted-foreground" />
}
