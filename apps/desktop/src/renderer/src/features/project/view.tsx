import { extensionOf, fileKind, isImage, type FileNode } from '@co-write/shared'
import {
  ChevronDown,
  ChevronRight,
  FileImage,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  Trash2,
} from 'lucide-react'
import { useEffect, type ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, Field } from '@/components/ui/dialog'
import { IconButton, ListRow, SectionHeader } from '@/components/ui/section'
import { localPath, useDocument } from '@/features/document/model'
import { workbenchIntents } from '@/features/workbench/intent'
import { fileName } from '@/kit/links'
import { projectIntents } from './intent'
import { useProject } from './model'

function Tree({
  nodes,
  depth,
  collapsed,
  activePath,
  canChange,
}: {
  nodes: readonly FileNode[]
  depth: number
  collapsed: readonly string[]
  activePath: string | null
  canChange: boolean
}) {
  return nodes.map((node) => {
    if (node.kind === 'file') {
      return (
        <div key={node.path} className="group relative">
          <ListRow
            depth={depth}
            active={node.path === activePath}
            onClick={() => void projectIntents.openFile(node.path)}
            onKeyDown={(event) => {
              if (!canChange) return
              if (event.key === 'Delete') void projectIntents.trashFile(node.path)
              if (event.key === 'F2') workbenchIntents.openDialog('rename', node.path)
            }}
            onContextMenu={(event) => {
              event.preventDefault()
              void projectIntents.showFileMenu(node.path)
            }}
            title={node.path}
            className={canChange ? 'pr-8' : undefined}
          >
            {isImage(fileKind(node.path)) ? (
              <FileImage className="text-muted-foreground" />
            ) : (
              <FileText className="text-muted-foreground" />
            )}
            <span className="truncate">{node.name}</span>
          </ListRow>
          {canChange && (
            <IconButton
              label={`Move ${node.name} to the trash`}
              className="absolute top-0.25 right-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
              onClick={() => void projectIntents.trashFile(node.path)}
            >
              <Trash2 />
            </IconButton>
          )}
        </div>
      )
    }
    const open = !collapsed.includes(node.path)
    return (
      <div key={node.path} role="group" aria-label={node.name}>
        <ListRow
          depth={depth}
          aria-expanded={open}
          onClick={() => projectIntents.toggleFolder(node.path)}
        >
          {open ? <ChevronDown /> : <ChevronRight />}
          <span className="truncate">{node.name}</span>
        </ListRow>
        {open && node.children && (
          <Tree
            nodes={node.children}
            depth={depth + 1}
            collapsed={collapsed}
            activePath={activePath}
            canChange={canChange}
          />
        )}
      </div>
    )
  })
}

/** Renames the file at `path`, or moves it if another folder is typed. */
export function RenameDialog({
  path,
  ...common
}: { path: string } & Pick<ComponentProps<typeof Dialog>, 'error' | 'busy' | 'onClose'>) {
  return (
    <Dialog
      {...common}
      title={`Rename ${fileName(path)}`}
      description="Another folder moves it there. Links to it are not updated."
      onSubmit={(form) =>
        void workbenchIntents.submitDialog(() =>
          projectIntents.renameFile(path, String(form.get('name') ?? '')),
        )
      }
      actions={
        <Button size="sm" type="submit">
          Rename
        </Button>
      }
    >
      <Field
        label="New name"
        name="name"
        defaultValue={path}
        autoFocus
        required
        onFocus={({ currentTarget }) =>
          currentTarget.setSelectionRange(
            path.length - fileName(path).length,
            path.length - extensionOf(path).length,
          )
        }
      />
    </Dialog>
  )
}

/** The local half of the files column: the open folder's documents. */
export function FilesView() {
  const project = useProject((s) => s.state)
  const document = useDocument((s) => s.state)
  const activePath = localPath(document)

  useEffect(() => {
    void projectIntents.restore()
    return projectIntents.listen()
  }, [])

  return (
    <section aria-label="Files" className="flex min-h-0 flex-1 flex-col">
      <SectionHeader title={project.tag === 'open' ? project.name : 'Files'}>
        {project.tag === 'open' && project.file === null && (
          <IconButton label="New file" onClick={() => workbenchIntents.openDialog('new-file')}>
            <FilePlus />
          </IconButton>
        )}
        <IconButton
          label="Open folder"
          disabled={project.tag === 'opening'}
          onClick={() => void projectIntents.openFolder()}
        >
          <FolderOpen />
        </IconButton>
      </SectionHeader>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {project.tag === 'open' ? (
          project.tree.length > 0 ? (
            <>
              <Tree
                nodes={project.tree}
                depth={0}
                collapsed={project.collapsed}
                activePath={activePath}
                canChange={project.file === null}
              />
              {project.error && (
                <p role="alert" className="px-3 py-1 text-xs text-destructive">
                  {project.error}
                </p>
              )}
              {project.file !== null && (
                <div className="px-3 py-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void projectIntents.openFileFolder()}
                  >
                    <FolderOpen className="size-3.5" /> Open the “{project.name}” folder
                  </Button>
                </div>
              )}
            </>
          ) : (
            <p className="px-3 py-2 text-xs text-muted-foreground">No documents here yet.</p>
          )
        ) : (
          <div className="flex flex-col items-start gap-2 px-3 py-2">
            <p className="text-xs text-muted-foreground">
              {project.tag === 'opening' ? 'Opening…' : 'No folder open.'}
            </p>
            {project.tag === 'none' && (
              <Button size="sm" variant="outline" onClick={() => void projectIntents.openFolder()}>
                <FolderOpen className="size-3.5" /> Open folder
              </Button>
            )}
            {project.tag === 'none' && project.recent.length > 0 && (
              <nav aria-label="Recent folders" className="-mx-3 mt-2 self-stretch">
                <p className="px-3 pb-1 text-xs text-muted-foreground">Recent</p>
                {project.recent.map(({ id, name, path }) => (
                  <ListRow key={id} title={path} onClick={() => void projectIntents.openRecent(id)}>
                    <Folder className="text-muted-foreground" />
                    <span className="truncate">{name}</span>
                  </ListRow>
                ))}
              </nav>
            )}
            {project.tag === 'none' && project.error && (
              <p role="alert" className="text-xs text-destructive">
                {project.error}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
