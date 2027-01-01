import { SPELLCHECK_LANGUAGES } from '@co-write/shared'
import { Minus, Plus } from 'lucide-react'
import { useEffect, type ChangeEvent } from 'react'
import { Button, buttonVariants } from '@/components/ui/button'
import { IconButton } from '@/components/ui/section'
import { workbenchIntents } from '@/features/workbench/intent'
import { FONT_SIZE, TAB_SIZE, type Settings } from '@/kit/settings'
import { PRESETS, themeCss, themeOf } from '@/kit/themes'
import { cn } from '@/lib/utils'
import { settingsIntents, type Switch } from './intent'
import { useInstalledThemes, useSettings } from './model'

/** The colors of the whole app, which everything else takes from these variables. */
export function ThemeStyle() {
  const theme = useSettings((s) => themeOf(s.state.settings))
  return <style>{themeCss(theme)}</style>
}

const SELECT =
  'h-7 max-w-52 min-w-0 rounded-md bg-input px-2 text-[13px] text-foreground focus:ring-1 focus:ring-ring focus:outline-none'

/** Runs what may fail with something to tell, which the dialog then shows. */
const attempt = (action: () => Promise<null>) =>
  void workbenchIntents.submitDialog(action, { keepOpen: true })

/** Before the id of a theme that is not added yet. */
const INSTALLED = 'installed:'

function ThemeField() {
  const settings = useSettings((s) => s.state.settings)
  const installed = useInstalledThemes((s) => s.state.themes)
  const theme = themeOf(settings)
  useEffect(() => void settingsIntents.findInstalled(), [])

  const choose = ({ target: { value } }: ChangeEvent<HTMLSelectElement>) => {
    if (!value.startsWith(INSTALLED)) return settingsIntents.update({ theme: value })
    attempt(() => settingsIntents.addInstalled(value.slice(INSTALLED.length)))
  }
  const pick = ({ target }: ChangeEvent<HTMLInputElement>) => {
    const file = target.files?.[0]
    target.value = '' // so that picking the same file again is a change
    if (file) attempt(() => settingsIntents.importTheme(file))
  }

  const groups = [
    { label: 'Built in', prefix: '', themes: PRESETS },
    { label: 'Added', prefix: '', themes: settings.themes },
    { label: 'Installed in VS Code', prefix: INSTALLED, themes: installed },
  ]
  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex items-center justify-between gap-4 text-sm">
        Theme
        <select value={theme.id} onChange={choose} className={SELECT}>
          {groups
            .filter(({ themes }) => themes.length > 0)
            .map(({ label, prefix, themes }) => (
              <optgroup key={label} label={label}>
                {themes.map(({ id, name }) => (
                  <option key={id} value={prefix + id}>
                    {name}
                  </option>
                ))}
              </optgroup>
            ))}
        </select>
      </label>
      <div className="flex justify-end gap-1">
        {settings.themes.includes(theme) && (
          <Button
            size="sm"
            variant="ghost"
            type="button"
            className="hover:bg-surface"
            onClick={() => settingsIntents.removeTheme(theme.id)}
          >
            Remove
          </Button>
        )}
        <label
          className={cn(
            buttonVariants({ size: 'sm', variant: 'ghost' }),
            'cursor-pointer focus-within:ring-2 focus-within:ring-ring hover:bg-surface',
          )}
        >
          Import VS Code theme…
          <input type="file" accept=".json,.jsonc" className="sr-only" onChange={pick} />
        </label>
      </div>
    </div>
  )
}

function Stepper({
  label,
  value,
  range,
  onChange,
}: {
  label: string
  value: number
  range: { readonly min: number; readonly max: number }
  onChange: (value: number) => void
}) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span>{label}</span>
      <div className="flex items-center gap-1">
        <IconButton
          label={`Decrease ${label.toLowerCase()}`}
          disabled={value <= range.min}
          onClick={() => onChange(value - 1)}
        >
          <Minus />
        </IconButton>
        <output className="w-6 text-center tabular-nums">{value}</output>
        <IconButton
          label={`Increase ${label.toLowerCase()}`}
          disabled={value >= range.max}
          onClick={() => onChange(value + 1)}
        >
          <Plus />
        </IconButton>
      </div>
    </div>
  )
}

function Checkbox({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="flex items-center justify-between text-sm">
      {label}
      <input
        type="checkbox"
        className="size-4 accent-primary"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  )
}

/** “English (United States)” rather than “American English”, so the variants line up. */
const languageNames = new Intl.DisplayNames('en', {
  type: 'language',
  languageDisplay: 'standard',
})

const AUTO_SAVE: readonly { value: Settings['autoSave']; label: string }[] = [
  { value: 'off', label: 'Never' },
  { value: 'delay', label: 'After a pause in typing' },
  { value: 'blur', label: 'When the focus leaves' },
]

const SWITCHES: readonly { key: Switch; label: string }[] = [
  { key: 'insertSpaces', label: 'Indent with spaces' },
  { key: 'wrap', label: 'Wrap long lines' },
  { key: 'lineNumbers', label: 'Line numbers' },
  { key: 'remoteImages', label: 'Load remote images' },
  { key: 'spellcheck', label: 'Check spelling' },
]

/** The settings dialog's controls. Every change applies at once, in all windows. */
export function SettingsFields() {
  const settings = useSettings((s) => s.state.settings)
  return (
    <>
      <ThemeField />
      <Stepper
        label="Font size"
        value={settings.fontSize}
        range={FONT_SIZE}
        onChange={(fontSize) => settingsIntents.update({ fontSize })}
      />
      <Stepper
        label="Tab size"
        value={settings.tabSize}
        range={TAB_SIZE}
        onChange={(tabSize) => settingsIntents.update({ tabSize })}
      />
      {SWITCHES.map(({ key, label }) => (
        <Checkbox
          key={key}
          label={label}
          checked={settings[key]}
          onChange={(checked) => settingsIntents.update({ [key]: checked })}
        />
      ))}
      <label className="flex items-center justify-between gap-4 text-sm">
        Save automatically
        <select
          value={settings.autoSave}
          onChange={({ target }) =>
            settingsIntents.update({ autoSave: target.value as Settings['autoSave'] })
          }
          className={SELECT}
        >
          {AUTO_SAVE.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {settings.spellcheck && (
        <fieldset className="flex flex-col gap-2 pl-4 text-subtle-foreground">
          <legend className="sr-only">Languages to check</legend>
          {SPELLCHECK_LANGUAGES.map((language) => (
            <Checkbox
              key={language}
              label={languageNames.of(language) ?? language}
              checked={settings.languages.includes(language)}
              onChange={() => settingsIntents.toggleLanguage(language)}
            />
          ))}
        </fieldset>
      )}
    </>
  )
}
