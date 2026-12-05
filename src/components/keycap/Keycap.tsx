import type { CSSProperties, MouseEvent, ReactNode } from 'react'
import type { Legend } from '../../lib/legend/describe'
import { LEGEND_SCALE, UNIT_EM, fitLegend, type LegendSize } from '../../lib/legend/fit'

/** Props for a single keycap. */
export interface KeycapProps {
  /** Legend to display, usually from `describeBinding`. */
  legend: Legend
  /** Keycap width in units (1, 1.25, 1.5, 2, ...). Defaults to 1. */
  w?: number
  /** Whether this key is the current selection. */
  selected?: boolean
  /** Whether this key differs from the saved keymap. */
  changed?: boolean
  /** Called on activation, with the click for modifier keys. Without it the keycap is inert. */
  onSelect?: (event: MouseEvent<HTMLButtonElement>) => void
  /** Optional tooltip. Defaults to the full, un-abbreviated legend. */
  title?: string
}

/**
 * Keycap base unit, controlled by the `--keycap-unit` CSS variable. The legend font is
 * `unit / UNIT_EM` so the width model in `fitLegend` matches what the browser draws.
 */
const UNIT = 'var(--keycap-unit, 3.5rem)'

/**
 * Accent colour per legend kind, drawn as a bottom strip. Uses the tokens documented in
 * docs/theme.md; kinds without a token get no strip, so every key keeps `--keycap-face`.
 */
const KIND_ACCENT: Partial<Record<Legend['kind'], string>> = {
  layer: 'var(--layer-1)',
  holdtap: 'var(--arc-holdtap)',
  macro: 'var(--arc-macro)',
  bluetooth: 'var(--arc-bluetooth)',
}

/** CSS font-size for a legend step, derived from the keycap unit. */
function fontSize(size: LegendSize, scale = 1): string {
  return `calc(${UNIT} / ${UNIT_EM} * ${LEGEND_SCALE[size] * scale})`
}

/** Splits fitted text on its line break and renders each line on its own row. */
function lines(text: string): ReactNode {
  return text.split('\n').map((line, index) => (
    <span key={index} className="block">
      {line}
    </span>
  ))
}

/**
 * A keycap showing a fitted legend. Legends always fit the keycap width: abbreviation,
 * font-size step-down and two-line wrapping happen in `fitLegend`, not in CSS.
 */
export function Keycap({
  legend,
  w: units = 1,
  selected = false,
  changed = false,
  onSelect,
  title,
}: KeycapProps) {
  const full = [legend.primary, legend.secondary].filter(Boolean).join(', ') || 'Empty key'
  const main = fitLegend(legend.primary, units)
  const sub = legend.secondary ? fitLegend(legend.secondary, units) : null

  const accent = KIND_ACCENT[legend.kind]
  const style: CSSProperties = {
    width: `calc(${UNIT} * ${units})`,
    height: UNIT,
    background: 'var(--keycap-skirt)',
    color: 'var(--keycap-legend)',
    borderColor: 'var(--keycap-edge)',
    borderBottomColor: accent ?? 'var(--keycap-edge)',
    outline: selected ? '2px solid var(--focus-ring)' : undefined,
    outlineOffset: selected ? 2 : undefined,
    boxShadow: 'inset 0 1px var(--keycap-highlight), 0 1px 0 var(--keycap-edge)',
  }

  return (
    <button
      type="button"
      className="relative inline-flex flex-col items-center justify-center overflow-visible rounded-[5px] border border-b-[3px] px-px text-center leading-[1.05] font-medium select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
      style={style}
      aria-label={full}
      aria-pressed={onSelect ? selected : undefined}
      title={title ?? full}
      data-kind={legend.kind}
      data-selected={selected || undefined}
      data-changed={changed || undefined}
      onClick={onSelect}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-[2px] top-[2px] bottom-[3px] rounded-[3px] border-t"
        style={{ background: 'var(--keycap-face)', borderTopColor: 'var(--keycap-highlight)' }}
      />
      {sub ? (
        <span
          className="absolute top-[5%] left-[7%] z-[1] font-mono leading-none opacity-80"
          style={{ fontSize: fontSize(sub.size, 0.6), color: 'var(--keycap-sublegend)' }}
        >
          {lines(sub.text)}
        </span>
      ) : null}
      <span
        className="relative z-[1] whitespace-pre"
        style={{ fontSize: fontSize(main.size), lineHeight: main.lines === 2 ? 1 : 1.1 }}
      >
        {lines(main.text)}
      </span>
      {changed ? (
        <span
          aria-hidden="true"
          className="absolute top-[4%] right-[6%] size-1.5"
          style={{ background: 'var(--status-warning)' }}
        />
      ) : null}
    </button>
  )
}
