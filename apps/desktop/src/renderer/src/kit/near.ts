import { useEffect, useRef, useState, type RefObject } from 'react'

/** Whether the element with the returned ref has come near the screen yet; with `follow`, whether it is. */
export function useNear<T extends Element>(follow = false): [RefObject<T | null>, boolean] {
  const place = useRef<T>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    if ((near && !follow) || !place.current) return
    const observer = new IntersectionObserver(
      (entries) => setNear(entries.at(-1)!.isIntersecting),
      { scrollMargin: '1000px' },
    )
    observer.observe(place.current)
    return () => observer.disconnect()
  }, [near, follow])
  return [place, near]
}
