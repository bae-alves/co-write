/**
 * `contract.json` says what both ends exchange. The server's `ContractTest` derives it from the
 * Kotlin types; here the types of `api.ts` have to match it. They are gone at runtime, so the
 * TypeScript compiler reads them.
 */
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import contract from '../contract.json'
import { CollabCloseCode, TRASH_DAYS } from './api'

const path = new URL('./api.ts', import.meta.url).pathname
const program = ts.createProgram([path], {
  strict: true,
  target: ts.ScriptTarget.ES2023,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  skipLibCheck: true,
  types: [],
})
const checker = program.getTypeChecker()

const types = new Map(
  checker
    .getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(path)!)!)
    .filter(({ flags }) => flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias))
    .map((symbol) => [symbol.name, checker.getDeclaredTypeOfSymbol(symbol)]),
)

/** The names of a union such as `'a' | 'b'`, or null for any other type. */
const names = (type: ts.Type): string[] | null =>
  type.isUnion() && type.types.every((each) => each.isStringLiteral())
    ? type.types.map((each) => (each as ts.StringLiteralType).value)
    : null

/** A type the way `contract.json` writes it. */
function shape(type: ts.Type): unknown {
  if (type.flags & ts.TypeFlags.StringLike || names(type)) return 'string'
  if (type.flags & ts.TypeFlags.NumberLike) return 'number'
  if (type.flags & ts.TypeFlags.BooleanLike) return 'boolean'
  if (checker.isArrayType(type)) {
    return checker.getTypeArguments(type as ts.TypeReference).map(shape)
  }
  if (!(type.flags & ts.TypeFlags.Object)) return checker.typeToString(type)
  return Object.fromEntries(
    checker.getPropertiesOfType(type).map((property) => {
      const optional = (property.flags & ts.SymbolFlags.Optional) !== 0
      const value = checker.getTypeOfSymbol(property)
      return [
        property.name + (optional ? '?' : ''),
        shape(optional ? checker.getNonNullableType(value) : value),
      ]
    }),
  )
}

describe('the contract with the server', () => {
  it.each(Object.entries(contract.types))('%s is what the server speaks', (name, expected) => {
    const type = types.get(name)
    expect(type && shape(type)).toEqual(expected)
  })

  it('has every type of api.ts', () => {
    expect([...types.keys()].filter((name) => name !== 'Role').sort()).toEqual(
      Object.keys(contract.types).sort(),
    )
  })

  it('has the same roles, close codes and days in the trash', () => {
    expect(names(types.get('Role')!)?.sort()).toEqual([...contract.roles].sort())
    expect(CollabCloseCode).toEqual(contract.closeCodes)
    expect(TRASH_DAYS).toBe(contract.trashDays)
  })
})
