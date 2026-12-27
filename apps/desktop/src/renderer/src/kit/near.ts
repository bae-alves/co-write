import { useEffect, useRef, useState, type RefObject } from 'react'

/** Whether the element with the returned ref has come near the screen yet. */
export function useNear<T extends Element>(): [RefObject<T | null>, boolean] {
  const place = useRef<T>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (near || !place.current) return
    const observer = new IntersectionObserver(
      (entries) => setNear(entries.some((entry) => entry.isIntersecting)),
      { scrollMargin: '1000px' },
    )
    observer.observe(place.current)
    return () => observer.disconnect()
  }, [near])
  return [place, near]
}
