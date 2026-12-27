import { ImageOff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ImageViewer } from '@/features/viewer/view'
import { formatBytes } from '@/kit/bytes'
import { assetIntents } from './intent'
import { useAssets } from './model'

const nameOf = (path: string): string => path.split('/').at(-1) ?? path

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

  const name = alt || nameOf(path)
  return (
    <span ref={place}>
      {asset?.status === 'ready' && <img src={asset.url} alt={alt} title={title} />}
      {asset?.status === 'failed' && <ImageCard name={name} detail={path} reason={asset.reason} />}
    </span>
  )
}

/** The image at `path`, kept as long as the calling view is there. */
function useAsset(path: string) {
  useEffect(() => assetIntents.retain(path), [path])
  return useAssets((s) => s.state.images.get(path))
}

/** An image file on its own. */
export function OpenImage({ path }: { path: string }) {
  const asset = useAsset(path)
  const [broken, setBroken] = useState('')
  if (asset?.status === 'ready' && broken !== asset.url) {
    const { url } = asset
    return <ImageViewer src={url} name={nameOf(path)} autoFocus onError={() => setBroken(url)} />
  }
  if (!asset || asset.status === 'loading') return null
  const reason = asset.status === 'failed' ? asset.reason : 'This file is not a valid image.'
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <ImageCard name={nameOf(path)} reason={reason} />
    </div>
  )
}

/** What there is to say about an image file, in place of its source. */
export function ImageFacts({ path }: { path: string }) {
  const asset = useAsset(path)
  const [size, setSize] = useState({ url: '', width: 0, height: 0 })
  const url = asset?.status === 'ready' ? asset.url : null
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-sm text-muted-foreground">
      {url && (
        <img
          src={url}
          alt=""
          className="max-h-24 max-w-32"
          onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) =>
            setSize({ url, width, height })
          }
        />
      )}
      <ul aria-label="Image" className="text-center">
        <li>{path.split('.').at(-1)?.toUpperCase()} image</li>
        {size.url === url && (
          <li>
            {size.width} × {size.height} pixels
          </li>
        )}
        {asset?.status === 'ready' && <li>{formatBytes(asset.bytes)}</li>}
      </ul>
    </div>
  )
}

/** In the status bar: why a pasted or dropped image was not added. */
export function AssetNoticeView() {
  const notice = useAssets((s) => s.state.notice)
  if (!notice) return null
  return (
    <span role="alert" className="truncate text-warning">
      {notice}
    </span>
  )
}
