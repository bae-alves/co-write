const MAX_PLACES = 100

/** The places someone has been, to go back to and forward again. `Place`s are never changed. */
export interface History<Place> {
  /** `place` is left for a new one, so there is nothing ahead any more. */
  leave(place: Place): void
  /** The place before `here`, or null if there is none. `here` is what `forward` returns to. */
  back(here: Place | null): Place | null
  forward(here: Place | null): Place | null
  /** Whether there is somewhere to go. */
  leads(direction: 'back' | 'forward', here: Place | null): boolean
  /** Replaces every place by what `change` makes of it; null forgets it. */
  update(change: (place: Place) => Place | null): void
}

export function createHistory<Place>(same: (a: Place, b: Place) => boolean): History<Place> {
  /** Both with the nearest place last. */
  let behind: Place[] = []
  let ahead: Place[] = []

  const travel = (from: Place[], to: Place[], here: Place | null): Place | null => {
    // Going nowhere would look like it doesn't work.
    while (here !== null && from.length > 0 && same(from.at(-1)!, here)) from.pop()
    const place = from.pop() ?? null
    if (place !== null && here !== null) to.push(here)
    return place
  }

  return {
    leave(place) {
      behind = [...behind, place].slice(-MAX_PLACES)
      ahead = []
    },
    back: (here) => travel(behind, ahead, here),
    forward: (here) => travel(ahead, behind, here),
    leads: (direction, here) =>
      (direction === 'back' ? behind : ahead).some((place) => here === null || !same(place, here)),
    update(change) {
      const changed = (places: Place[]) => places.map(change).filter((place) => place !== null)
      behind = changed(behind)
      ahead = changed(ahead)
    },
  }
}
