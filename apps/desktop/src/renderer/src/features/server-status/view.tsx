import { RefreshCw } from 'lucide-react'
import { IconButton } from '@/components/ui/section'
import { workbenchIntents } from '@/features/workbench/intent'
import { cn } from '@/lib/utils'
import { serverStatusIntents } from './intent'
import { useServerStatus } from './model'

const chooseServer = () => workbenchIntents.openDialog('server')

/** The chosen server and whether it is up. Clicking its name changes the server. */
export function ServerStatusView() {
  const status = useServerStatus((s) => s.state)
  if (status.tag === 'loading') return null
  if (status.tag === 'none') {
    return (
      <button type="button" className="hover:text-foreground" onClick={chooseServer}>
        No server · Connect…
      </button>
    )
  }

  const host = new URL(status.url).host
  return (
    <div className="flex items-center gap-1.5">
      <span
        aria-hidden
        className={cn(
          'size-1.5 rounded-full',
          status.tag === 'online'
            ? 'bg-success'
            : status.tag === 'offline'
              ? 'bg-destructive'
              : 'bg-muted-foreground',
        )}
      />
      <button
        type="button"
        role="status"
        className="max-w-64 truncate hover:text-foreground"
        title={status.tag === 'offline' ? `${status.reason} · Change server…` : 'Change server…'}
        onClick={chooseServer}
      >
        {status.tag === 'checking' && `Checking ${host}…`}
        {status.tag === 'online' && `${host} (v${status.version})`}
        {status.tag === 'offline' && `${host} offline: ${status.reason}`}
      </button>
      <IconButton
        label="Check server"
        className="size-5"
        disabled={status.tag === 'checking'}
        onClick={() => void serverStatusIntents.checkServer()}
      >
        <RefreshCw className={cn(status.tag === 'checking' && 'animate-spin')} />
      </IconButton>
    </div>
  )
}
