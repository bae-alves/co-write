import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { instanceOf, useServerStatus } from '@/features/server-status/model'
import { workbenchIntents } from '@/features/workbench/intent'
import { accountIntents } from './intent'
import { useSignInMethods } from './model'

/** Key actions run inside the open dialog: busy and errors show there, and it stays open. */
const inDialog =
  (action: () => Promise<string | null>, { keepOpen = true } = {}) =>
  () =>
    void workbenchIntents.submitDialog(action, { keepOpen })

/** This machine's key: its fingerprint, and moving it between machines. */
export function MachineKey() {
  const methods = useSignInMethods((s) => s.state)
  const local = methods.tag === 'known' ? methods.local : null

  useEffect(() => {
    void accountIntents.loadSignInMethods()
  }, [])

  return (
    <div className="flex flex-col gap-1.5 rounded-md bg-input/60 p-2.5 text-xs text-subtle-foreground">
      <span>This machine&apos;s key</span>
      {methods.tag === 'unknown' ? (
        <span>…</span>
      ) : local ? (
        <code className="truncate text-foreground" title={local.fingerprint}>
          {local.fingerprint}
        </code>
      ) : (
        <span>None yet. Creating an account makes one, or import the key you use elsewhere.</span>
      )}
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          title={local ? "Replaces this machine's key" : undefined}
          onClick={inDialog(() => accountIntents.importKey())}
        >
          Import…
        </Button>
        {local && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            title="Saves the private key to a file. Keep it safe: it signs in as you."
            onClick={inDialog(() => accountIntents.exportKey())}
          >
            Export…
          </Button>
        )}
      </div>
    </div>
  )
}

/** "Continue with GitHub", … for each provider the server offers. Signed in, they link instead. */
export function ProviderButtons({ verb, keepOpen }: { verb: string; keepOpen: boolean }) {
  const providers = useServerStatus((s) => instanceOf(s.state)?.oauth ?? [])
  if (providers.length === 0) return null
  return (
    <div className="flex flex-col gap-1.5">
      {providers.map((provider) => (
        <Button
          key={provider.id}
          type="button"
          size="sm"
          variant="outline"
          title="Opens your browser"
          onClick={inDialog(() => accountIntents.signInWith(provider.id), { keepOpen })}
        >
          {verb} {provider.name}
        </Button>
      ))}
    </div>
  )
}

/** The server refuses to remove an account's last way in; so does the button. */
function RemoveButton({
  label,
  ways,
  onClick,
}: {
  label: string
  ways: number
  onClick: () => Promise<string | null>
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="ml-auto shrink-0"
      disabled={ways <= 1}
      title={ways <= 1 ? 'Your account needs a way to sign in.' : undefined}
      onClick={inDialog(onClick)}
    >
      {label}
    </Button>
  )
}

/** The signed-in account's keys and OAuth sign-ins, and a field to add another machine's key. */
export function AccountKeys() {
  const methods = useSignInMethods((s) => s.state)
  const providers = useServerStatus((s) => instanceOf(s.state)?.oauth ?? [])
  const local = methods.tag === 'known' ? methods.local : null
  const account = methods.tag === 'known' ? methods.keys : null
  const identities = methods.tag === 'known' ? (methods.identities ?? []) : []
  const ways = (account?.length ?? 0) + identities.length
  const providerName = (id: string) => providers.find((p) => p.id === id)?.name ?? id

  return (
    <>
      <ul aria-label="SignInMethods" className="flex flex-col gap-1 text-xs">
        {account === null && <li className="text-muted-foreground">Loading keys…</li>}
        {account?.map((key) => (
          <li key={key.id} className="flex items-center gap-2">
            <code className="min-w-0 truncate text-foreground" title={key.fingerprint}>
              {key.fingerprint}
            </code>
            {key.fingerprint === local?.fingerprint && (
              <span className="shrink-0 text-muted-foreground">this machine</span>
            )}
            <RemoveButton
              label="Remove"
              ways={ways}
              onClick={() => accountIntents.removeKey(key.id)}
            />
          </li>
        ))}
        {identities.map((identity) => (
          <li key={`identity-${identity.id}`} className="flex items-center gap-2">
            <span className="min-w-0 truncate text-foreground">
              {providerName(identity.provider)}: {identity.name}
            </span>
            <RemoveButton
              label="Unlink"
              ways={ways}
              onClick={() => accountIntents.unlink(identity.id)}
            />
          </li>
        ))}
      </ul>
      <ProviderButtons verb="Link" keepOpen />
      <label className="flex flex-col gap-1 text-xs text-subtle-foreground">
        Add another machine&apos;s public key
        <textarea
          // Cleared once the key shows up in the list.
          key={account?.length ?? 0}
          name="publicKey"
          rows={3}
          placeholder="-----BEGIN PUBLIC KEY-----"
          className="rounded-md bg-input px-2.5 py-1.5 font-mono text-[11px] text-foreground placeholder:text-muted-foreground focus:ring-1 focus:ring-ring focus:outline-none"
        />
      </label>
      {local && (
        <label className="flex flex-col gap-1 text-xs text-subtle-foreground">
          This machine&apos;s public key, to add on another account or server
          <textarea
            readOnly
            rows={3}
            value={local.publicKey}
            onFocus={(event) => event.currentTarget.select()}
            className="rounded-md bg-input px-2.5 py-1.5 font-mono text-[11px] text-foreground focus:outline-none"
          />
        </label>
      )}
    </>
  )
}
