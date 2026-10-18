import { Eye, Plus, RefreshCw, Trash2, Users } from 'lucide-react'
import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { IconButton, ListRow, SectionHeader } from '@/components/ui/section'
import { useAccount } from '@/features/account/model'
import { useDocument } from '@/features/document/model'
import { instanceOf, useServerStatus } from '@/features/server-status/model'
import { workbenchIntents } from '@/features/workbench/intent'
import { cn } from '@/lib/utils'
import { sharedDocsIntents } from './intent'
import { useSharedDocs } from './model'

/** The server half of the files column: documents shared with the signed-in user. */
export function SharedDocsView() {
  const docs = useSharedDocs((s) => s.state)
  const account = useAccount((s) => s.state)
  const document = useDocument((s) => s.state)
  const server = useServerStatus((s) => s.state)
  const online = server.tag === 'online'
  const noAccounts = instanceOf(server)?.auth === 'none'
  const activeId = 'ref' in document && document.ref.kind === 'remote' ? document.ref.docId : null

  useEffect(() => {
    void sharedDocsIntents.refresh()
    return sharedDocsIntents.listen()
  }, [])

  if (server.tag === 'none') {
    return (
      <section aria-label="Shared documents" className="flex shrink-0 flex-col pt-1">
        <SectionHeader title="Shared" />
        <div className="flex flex-col items-start gap-2 px-3 py-1 pb-3">
          <p className="text-xs text-muted-foreground">
            Connect to a co-write server to write together.
          </p>
          <Button size="sm" variant="outline" onClick={() => workbenchIntents.openDialog('server')}>
            Connect…
          </Button>
        </div>
      </section>
    )
  }
  // The server is unreachable and nobody is signed in: nothing here can work, so don't offer it.
  if (!online && account.tag !== 'signedIn') return null

  return (
    <section
      aria-label="Shared documents"
      className="flex max-h-[45%] min-h-0 shrink-0 flex-col pt-1"
    >
      <SectionHeader title="Shared">
        {account.tag === 'signedIn' && (
          <>
            <IconButton
              label="New shared document"
              onClick={() => workbenchIntents.openDialog('new-shared')}
            >
              <Plus />
            </IconButton>
            <IconButton
              label="Refresh"
              disabled={docs.tag === 'loading'}
              onClick={() => void sharedDocsIntents.refresh()}
            >
              <RefreshCw className={cn(docs.tag === 'loading' && 'animate-spin')} />
            </IconButton>
            {online && (
              <IconButton label="Trash" onClick={() => void sharedDocsIntents.openTrash()}>
                <Trash2 />
              </IconButton>
            )}
          </>
        )}
      </SectionHeader>
      <div className="min-h-0 overflow-y-auto pb-3">
        {account.tag !== 'signedIn' ? (
          <div className="flex flex-col items-start gap-2 px-3 py-1">
            <p className="text-xs text-muted-foreground">
              {noAccounts ? 'Choose a name to write together.' : 'Sign in to write together.'}
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={account.tag === 'restoring'}
              onClick={() => workbenchIntents.openDialog('sign-in')}
            >
              {noAccounts ? 'Choose a name' : 'Sign in'}
            </Button>
          </div>
        ) : docs.tag === 'hidden' ? null : (
          <>
            {docs.docs.map((doc) => {
              // Deleting needs the server: only the owner may, or anyone where nobody owns anything.
              const canDelete = online && (doc.role === 'owner' || noAccounts)
              return (
                <div key={doc.id} className="group relative">
                  <ListRow
                    active={doc.id === activeId}
                    onClick={() => void sharedDocsIntents.open(doc)}
                    title={
                      doc.owner && doc.owner !== account.username
                        ? `${doc.title} — shared by ${doc.owner}`
                        : doc.title
                    }
                    className={canDelete ? 'pr-8' : undefined}
                  >
                    {doc.role === 'viewer' ? (
                      <Eye className="text-muted-foreground" aria-label="read-only" />
                    ) : (
                      <Users className="text-muted-foreground" />
                    )}
                    <span className="truncate">{doc.title}</span>
                    {doc.owner && doc.owner !== account.username && (
                      <span className="ml-auto truncate pl-2 text-[11px] text-muted-foreground">
                        {doc.owner}
                      </span>
                    )}
                  </ListRow>
                  {canDelete && (
                    <IconButton
                      label={`Delete ${doc.title}…`}
                      className="absolute top-0.25 right-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      onClick={() => void sharedDocsIntents.askToDelete(doc)}
                    >
                      <Trash2 />
                    </IconButton>
                  )}
                </div>
              )
            })}
            {docs.docs.length === 0 && docs.tag === 'ready' && (
              <p className="px-3 py-1 text-xs text-muted-foreground">No shared documents yet.</p>
            )}
            {docs.tag === 'failed' && (
              <p role="alert" className="px-3 py-1 text-xs text-destructive">
                {docs.reason}
              </p>
            )}
          </>
        )}
      </div>
    </section>
  )
}
