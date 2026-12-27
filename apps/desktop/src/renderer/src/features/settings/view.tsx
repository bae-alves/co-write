import { SPELLCHECK_LANGUAGES } from '@co-write/shared'
import { Minus, Plus } from 'lucide-react'
import { IconButton } from '@/components/ui/section'
import { FONT_SIZE, TAB_SIZE, type Settings } from '@/kit/settings'
import { settingsIntents, type Switch } from './intent'
import { useSettings } from './model'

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
          className="h-7 rounded-md bg-input px-2 text-[13px] text-foreground focus:ring-1 focus:ring-ring focus:outline-none"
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
