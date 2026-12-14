// The shared controls a TypeScript screen uses, with their props written down. They are still
// JavaScript (ui.jsx, Icon.jsx, EmptyState.jsx), and tsc reads every prop a JavaScript component
// destructures as required; this says which ones really are. Goes when those files move to
// TypeScript (apps/gym/docs/dev/TYPESCRIPT.md).
import type {
  ButtonHTMLAttributes,
  ChangeEvent,
  InputHTMLAttributes,
  JSX,
  ReactNode,
  TextareaHTMLAttributes
} from 'react'
import * as ui from './ui.jsx'
import IconJs from './Icon.jsx'
import EmptyStateJs from './EmptyState.jsx'

type Component<P> = (props: P) => JSX.Element | null

export const Button = ui.Button as unknown as Component<
  ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: 'plain' | 'primary' | 'ghost' | 'danger' | 'tinted'
    size?: 'xs' | 'sm'
    icon?: string
    trailingIcon?: string
    children?: ReactNode
  }
>

export const NumberField = ui.NumberField as unknown as Component<
  Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
    value: number | null
    onChange: (v: number | null) => void
    decimal?: boolean
    nullable?: boolean
    fit?: boolean
  }
>

export const SearchField = ui.SearchField as unknown as Component<
  Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> & {
    value: string
    onChange: (e: ChangeEvent<HTMLInputElement>) => void
    onClear: () => void
  }
>

export const Icon = IconJs as unknown as Component<{ name: string; className?: string }>

export const EmptyState = EmptyStateJs as unknown as Component<{
  icon?: string
  title?: ReactNode
  text?: ReactNode
  children?: ReactNode
  className?: string
}>

export const TextField = ui.TextField as unknown as Component<InputHTMLAttributes<HTMLInputElement>>

export const TextArea = ui.TextArea as unknown as Component<TextareaHTMLAttributes<HTMLTextAreaElement>>

export const Check = ui.Check as unknown as Component<{
  checked: boolean
  onChange: (v: boolean) => void
  label?: string
  className?: string
}>

export const Switch = ui.Switch as unknown as Component<{
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
  'aria-label'?: string
}>

export interface SegOption<V> {
  value: V
  label?: ReactNode
  icon?: string
}
export const Segmented = ui.Segmented as unknown as <V>(props: {
  options: SegOption<V>[]
  value: V
  onChange: (v: V) => void
  className?: string
  ariaLabelledby?: string
  of?: string
}) => JSX.Element

export const Stepper = ui.Stepper as unknown as Component<{
  value: number
  onChange: (v: number) => void
  step?: number
  min?: number
  max?: number
  decimal?: boolean
  className?: string
  label?: ReactNode
  unit?: string
  disabled?: boolean
  ariaLabel?: string
}>

export const Section = ui.Section as unknown as Component<{
  title?: ReactNode
  footer?: ReactNode
  children?: ReactNode
  className?: string
}>

export const Row = ui.Row as unknown as Component<{
  icon?: string
  iconTint?: string
  title: ReactNode
  subtitle?: ReactNode
  value?: ReactNode
  accessory?: 'none' | 'chevron' | 'check'
  onClick?: () => void
  danger?: boolean
  children?: ReactNode
  className?: string
}>

export interface SelectOption<V> {
  value: V
  label: string
  subtitle?: string
}
export const SelectRow = ui.SelectRow as unknown as <V>(props: {
  icon?: string
  iconTint?: string
  title: string
  value: V
  options: SelectOption<V>[]
  onChange: (v: V) => void
  sheetTitle?: string
}) => JSX.Element

export const MenuButton = ui.MenuButton as unknown as (props: {
  title: string
  value: string
  options: { value: string; label: string }[]
  onChange: (v: string) => void
  className?: string
}) => JSX.Element
