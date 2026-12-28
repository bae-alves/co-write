import { Annotation, type Extension } from '@codemirror/state'
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view'
import { isImageFile } from './image-name'

/** A place in the text that waits for its image. */
interface Place {
  from: number
  to: number
}

const fills = Annotation.define<Place>()

/**
 * Pasting and dropping images. `add` stores the files and resolves to the Markdown that shows
 * them, or to null if there is none. It goes where the image was put, whatever is typed until then.
 */
export function imageInput(add: (files: readonly File[]) => Promise<string | null>): Extension {
  return ViewPlugin.fromClass(
    class {
      /** In the order the images came. */
      private readonly places: Place[] = []
      private gone = false

      constructor(private readonly view: EditorView) {}

      update({ changes, docChanged, transactions }: ViewUpdate) {
        if (!docChanged) return
        const filled = transactions.map((tr) => tr.annotation(fills)).find((place) => place)
        const index = filled ? this.places.indexOf(filled) : this.places.length
        this.places.forEach((place, i) => {
          if (place.from === place.to) {
            // What is typed there comes behind the image; other images keep their order.
            place.from = place.to = changes.mapPos(place.from, i > index ? 1 : -1)
          } else {
            place.from = changes.mapPos(place.from, 1)
            place.to = Math.max(place.from, changes.mapPos(place.to, -1))
          }
        })
      }

      destroy() {
        this.gone = true
      }

      /** Takes over if there are images in `data`. */
      take(data: DataTransfer | null, { from, to }: Place, userEvent: string): boolean {
        const files = [...(data?.files ?? [])].filter(isImageFile)
        // Office programs put a picture of the text next to the text.
        if (files.length === 0 || data?.getData('text/plain') || this.view.state.readOnly) {
          return false
        }
        void this.fill({ from, to }, files, userEvent)
        return true
      }

      private async fill(place: Place, files: readonly File[], userEvent: string) {
        this.places.push(place)
        const insert = await add(files)
        if (!this.gone && insert !== null) {
          const { from, to } = place
          const { main } = this.view.state.selection
          const waiting = main.from === from && main.to === to
          this.view.dispatch({
            changes: { from, to, insert },
            ...(waiting && { selection: { anchor: from + insert.length } }),
            annotations: fills.of(place),
            userEvent,
          })
        }
        this.places.splice(this.places.indexOf(place), 1)
      }
    },
    {
      eventHandlers: {
        paste(event, view) {
          return this.take(event.clipboardData, view.state.selection.main, 'input.paste')
        },
        drop(event, view) {
          const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }, false)
          return this.take(event.dataTransfer, { from: pos, to: pos }, 'input.drop')
        },
      },
    },
  )
}
