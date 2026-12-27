import { ImageOff } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { assetIntents } from './intent'
import { useAssets } from './model'

/** Stands in for an image that isn't shown: what it is, and on hover why. */
export function ImageCard({
  name,
  detail,
  label = name,
  reason,
}: {
  name: string
  detail?: string
  label?: string
  reason: string
}) {
  return (
    <span
      role="img"
      aria-label={label}
      title={reason}
      className="inline-flex max-w-full items-center gap-2 rounded-md bg-surface px-2 py-1 align-middle text-xs text-subtle-foreground"
    >
      <ImageOff className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">{name}</span>
      {detail && <span className="truncate text-muted-foreground">{detail}</span>}
    </span>
  )
}

/** An image of the open folder, loaded when it comes near the screen. */
export function AssetImage({
  path,
  alt = '',
  title,
}: {
  path: string
  alt?: string
  title?: string
}) {
  const asset = useAssets((s) => s.state.images.get(path))
  const place = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    // Known already, so this view shows it at once: hold on to it before it is freed.
    if (useAssets.getState().state.images.has(path)) return assetIntents.retain(path)
    if (!place.current) return
    let release: (() => void) | null = null
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        release ??= assetIntents.retain(path)
      },
      { scrollMargin: '1000px' },
    )
    observer.observe(place.current)
    return () => {
      observer.disconnect()
      release?.()
    }
  }, [path])

  const name = alt || (path.split('/').at(-1) ?? path)
  return (
    <span ref={place}>
      {asset?.status === 'ready' && <img src={asset.url} alt={alt} title={title} />}
      {asset?.status === 'failed' && <ImageCard name={name} detail={path} reason={asset.reason} />}
    </span>
  )
}
