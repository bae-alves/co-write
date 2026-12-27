import { TRASH_DAYS, type MemberRequest } from '@co-write/shared'
import { Button } from '@/components/ui/button'
import { Dialog, Field } from '@/components/ui/dialog'
import { accountIntents } from '@/features/account/intent'
import { useAccount } from '@/features/account/model'
import { AccountKeys, MachineKey, ProviderButtons } from '@/features/account/view'
import { isRemoteOpen, useDocument } from '@/features/document/model'
import { PaletteDialog } from '@/features/palette/view'
import { projectIntents } from '@/features/project/intent'
import { RenameDialog } from '@/features/project/view'
import { QuickOpenDialog } from '@/features/quick-open/view'
import { serverStatusIntents } from '@/features/server-status/intent'
import { instanceOf, useServerStatus } from '@/features/server-status/model'
import { SettingsFields } from '@/features/settings/view'
import { sharedDocsIntents } from '@/features/shared-docs/intent'
import { useSharedDocs, useTrash } from '@/features/shared-docs/model'
import { workbenchIntents } from '@/features/workbench/intent'
import { useWorkbench } from '@/features/workbench/model'

const text = (form: FormData, name: string) => String(form.get(name) ?? '')
const DAY_MS = 24 * 60 * 60 * 1000
const day = (ms: number) => new Date(ms).toLocaleDateString()
const close = () => workbenchIntents.closeDialog()

/** Whichever dialog the workbench model says is open. Each one only wires a form to an intent. */
export function Dialogs() {
  const workbench = useWorkbench((s) => s.state)
  const account = useAccount((s) => s.state)
  const document = useDocument((s) => s.state)
  const server = useServerStatus((s) => s.state)
  const sharedDocs = useSharedDocs((s) => s.state)
  const trash = useTrash((s) => s.state)
  const dialog = workbench.tag === 'ready' ? workbench.dialog : null
  if (!dialog) return null
  const common = { error: dialog.error, busy: dialog.busy, onClose: close }

  switch (dialog.kind) {
    case 'new-file':
      return (
        <Dialog
          {...common}
          title="New file"
          description="Created in the open folder. Sub-folders are fine."
          onSubmit={(form) =>
            void workbenchIntents.submitDialog(() => projectIntents.createFile(text(form, 'name')))
          }
          actions={
            <Button size="sm" type="submit">
              Create
            </Button>
          }
        >
          <Field label="File name" name="name" placeholder="notes/idea.md" autoFocus required />
        </Dialog>
      )

    case 'rename':
      return dialog.path && <RenameDialog {...common} path={dialog.path} />

    case 'quick-open':
      return <QuickOpenDialog onClose={close} />

    case 'command-palette':
      return <PaletteDialog onClose={close} />

    case 'settings':
      return (
        <Dialog
          {...common}
          title="Settings"
          description="They apply at once, on this machine only."
          onSubmit={close}
          actions={
            <Button size="sm" type="submit">
              Done
            </Button>
          }
        >
          <SettingsFields />
        </Dialog>
      )

    case 'new-shared':
      return (
        <Dialog
          {...common}
          title="New shared document"
          description="Lives on the server; invite people to it once it is open."
          onSubmit={(form) =>
            void workbenchIntents.submitDialog(() => sharedDocsIntents.create(text(form, 'title')))
          }
          actions={
            <Button size="sm" type="submit">
              Create
            </Button>
          }
        >
          <Field label="Title" name="title" placeholder="Meeting notes" autoFocus required />
        </Dialog>
      )

    case 'server':
      return (
        <Dialog
          {...common}
          title="Server"
          description="The co-write server to write on. Anyone can run one; the README shows how."
          onSubmit={(form) =>
            void workbenchIntents.submitDialog(() => serverStatusIntents.choose(text(form, 'url')))
          }
          actions={
            <Button size="sm" type="submit">
              Connect
            </Button>
          }
        >
          <Field
            label="Server address"
            name="url"
            placeholder="https://write.example.org"
            defaultValue={'url' in server ? server.url : ''}
            autoFocus
            required
          />
        </Dialog>
      )

    case 'sign-in':
      if (instanceOf(server)?.auth === 'none') {
        return (
          <Dialog
            {...common}
            title="Your name"
            description="This server has no accounts: everyone on it can edit every document. Others see this name on your cursor."
            onSubmit={(form) =>
              void workbenchIntents.submitDialog(async () =>
                accountIntents.setName(text(form, 'name')),
              )
            }
            actions={
              <Button size="sm" type="submit">
                Save
              </Button>
            }
          >
            <Field
              label="Name"
              name="name"
              defaultValue={account.tag === 'signedIn' ? account.username : ''}
              maxLength={32}
              autoFocus
              required
            />
          </Dialog>
        )
      }
      return (
        <Dialog
          {...common}
          title="Sign in"
          description="Your account on this co-write server. New here? Pick a name and create one: this machine gets a key that signs you in, no password needed."
          onSubmit={(form, submitter) =>
            void workbenchIntents.submitDialog(() =>
              accountIntents.signIn(
                submitter === 'register' ? 'register' : 'login',
                text(form, 'username'),
              ),
            )
          }
          actions={
            // Sign in comes first in the DOM: Enter submits with the form's first submit button.
            <>
              <Button size="sm" type="submit" value="login">
                Sign in
              </Button>
              <Button
                size="sm"
                variant="ghost"
                type="submit"
                value="register"
                className="order-first"
              >
                Create account
              </Button>
            </>
          }
        >
          <Field
            label="Username"
            name="username"
            autoComplete="username"
            defaultValue={account.tag === 'signedOut' ? '' : undefined}
            autoFocus
            required
          />
          <MachineKey />
          <ProviderButtons verb="Continue with" keepOpen={false} />
        </Dialog>
      )

    case 'account':
      if (account.tag !== 'signedIn') return null
      return (
        <Dialog
          {...common}
          title={account.username}
          description="Your account signs in with keys, one per machine, and with the accounts you link. Removing one signs out the sessions it started."
          onSubmit={(form) =>
            void workbenchIntents.submitDialog(
              () => accountIntents.addKey(text(form, 'publicKey')),
              { keepOpen: true },
            )
          }
          actions={
            <>
              <Button
                size="sm"
                variant="ghost"
                type="button"
                className="mr-auto text-destructive"
                onClick={() => workbenchIntents.openDialog('delete-account')}
              >
                Delete account…
              </Button>
              <Button
                size="sm"
                variant="ghost"
                type="button"
                onClick={() => void accountIntents.signOut().then(close)}
              >
                Sign out
              </Button>
              <Button size="sm" type="submit">
                Add key
              </Button>
            </>
          }
        >
          <AccountKeys />
          <MachineKey />
        </Dialog>
      )

    case 'delete-account': {
      if (account.tag !== 'signedIn') return null
      const owned =
        sharedDocs.tag === 'hidden' ? [] : sharedDocs.docs.filter((doc) => doc.role === 'owner')
      return (
        <Dialog
          {...common}
          title={`Delete ${account.username}?`}
          description="Your keys, linked sign-ins and access to shared documents go with it. This cannot be undone."
          onSubmit={() => void workbenchIntents.submitDialog(() => accountIntents.deleteAccount())}
          actions={
            <>
              <Button size="sm" variant="ghost" type="button" onClick={close}>
                Keep it
              </Button>
              <Button
                size="sm"
                type="submit"
                className="bg-destructive text-background hover:bg-destructive/80"
              >
                Delete account
              </Button>
            </>
          }
        >
          {owned.length > 0 ? (
            <div className="flex flex-col gap-1 text-xs text-subtle-foreground">
              <p>These documents are yours alone and are deleted with the account:</p>
              <ul className="list-disc pl-5 text-foreground">
                {owned.map((doc) => (
                  <li key={doc.id}>{doc.title}</li>
                ))}
              </ul>
              <p>To keep one, open it and make someone else its owner first (Share → Owner).</p>
            </div>
          ) : (
            <p className="text-xs text-subtle-foreground">You own no shared documents.</p>
          )}
        </Dialog>
      )
    }

    case 'delete-shared':
      if (!isRemoteOpen(document)) return null
      return (
        <Dialog
          {...common}
          title={`Delete “${document.title}”?`}
          description={`It disappears at once for everyone it is shared with. You can restore it from Trash for ${TRASH_DAYS} days; after that it is gone for good.`}
          onSubmit={(form) =>
            void workbenchIntents.submitDialog(() =>
              sharedDocsIntents.remove(text(form, 'confirm')),
            )
          }
          actions={
            <>
              <Button size="sm" variant="ghost" type="button" onClick={close}>
                Keep it
              </Button>
              <Button
                size="sm"
                type="submit"
                className="bg-destructive text-background hover:bg-destructive/80"
              >
                Delete
              </Button>
            </>
          }
        >
          <Field
            label={`Type “${document.title}” to confirm`}
            name="confirm"
            autoComplete="off"
            autoFocus
            required
          />
        </Dialog>
      )

    case 'trash':
      return (
        <Dialog
          {...common}
          title="Trash"
          description={`Shared documents you deleted. Each can be restored, with its content and members, for ${TRASH_DAYS} days.`}
          onSubmit={close}
          actions={
            <Button size="sm" type="submit">
              Done
            </Button>
          }
        >
          {trash.tag === 'ready' && trash.docs.length > 0 ? (
            <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto">
              {trash.docs.map((doc) => (
                <li key={doc.id} className="flex items-center gap-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-foreground">{doc.title}</p>
                    {doc.deletedAt !== undefined && (
                      <p className="text-[11px] text-muted-foreground">
                        Deleted {day(doc.deletedAt)} · gone for good{' '}
                        {day(doc.deletedAt + TRASH_DAYS * DAY_MS)}
                      </p>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    type="button"
                    onClick={() =>
                      void workbenchIntents.submitDialog(() => sharedDocsIntents.restore(doc.id), {
                        keepOpen: true,
                      })
                    }
                  >
                    Restore
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-subtle-foreground">
              {trash.tag === 'loading' || trash.tag === 'idle'
                ? 'Loading…'
                : trash.tag === 'failed'
                  ? trash.reason
                  : 'The trash is empty.'}
            </p>
          )}
        </Dialog>
      )

    case 'share':
      if (document.tag === 'local') {
        return (
          <Dialog
            {...common}
            title={`Share ${document.title}`}
            description="Uploads a copy to the server as a new shared document and opens it. The file on disk is left as it is."
            onSubmit={() => void workbenchIntents.submitDialog(() => sharedDocsIntents.publish())}
            actions={
              <Button size="sm" type="submit">
                Share
              </Button>
            }
          />
        )
      }
      if (isRemoteOpen(document)) {
        return (
          <Dialog
            {...common}
            title={`Share ${document.title}`}
            description="Editors can change the document; viewers can only read it. Changes apply at once, also to people who have it open."
            onSubmit={(form) =>
              void workbenchIntents.submitDialog(() =>
                sharedDocsIntents.invite(
                  text(form, 'username'),
                  text(form, 'role') as MemberRequest['role'] | 'none',
                ),
              )
            }
            actions={
              <Button size="sm" type="submit">
                Apply
              </Button>
            }
          >
            <Field label="Username" name="username" autoFocus required />
            <label className="flex flex-col gap-1 text-xs text-subtle-foreground">
              Role
              <select
                name="role"
                defaultValue="editor"
                className="h-8 rounded-md bg-input px-2 text-sm text-foreground focus:ring-1 focus:ring-ring focus:outline-none"
              >
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
                <option value="owner">Owner (you become an editor)</option>
                <option value="none">No access</option>
              </select>
            </label>
          </Dialog>
        )
      }
      return null
  }
}
