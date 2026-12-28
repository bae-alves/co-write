import { describe, expect, it } from 'vitest'
import { plantUmlError } from './plantuml'

const VERSION = 'PlantUML version $version$ / $git.commit.id$ [Unknown compile time]'

describe('plantUmlError', () => {
  it('finds the message below the code and names its line', () => {
    expect(
      plantUmlError([VERSION, '[From textarea (line 12) ]', '@startuml', 'oops', 'Syntax Error?']),
    ).toBe('Line 12: Syntax Error?')
  })

  it('keeps quiet about diagrams, whatever they say', () => {
    expect(plantUmlError([])).toBeNull()
    expect(plantUmlError(['Alice', 'Bob', 'Syntax Error?'])).toBeNull()
    // `version` is a diagram of its own, and participants can have any name.
    expect(plantUmlError([VERSION, 'Git Commit'])).toBeNull()
    expect(plantUmlError([VERSION])).toBeNull()
    expect(plantUmlError(['Alice', '[From textarea (line 1) ]', 'Bob'])).toBeNull()
  })

  it('spares the reader the report of a crash', () => {
    expect(
      plantUmlError(['An error has occurred!', 'PlantUML ($version$) has crashed.', 'RootCause …']),
    ).toBe('PlantUML failed to draw this diagram.')
  })

  it('tells about kinds of diagrams this build leaves out', () => {
    const title = 'Diagram not supported by this release of PlantUML'
    expect(plantUmlError([title, 'Sorry, but …', 'Possible causes:'])).toBe(title)
  })
})
