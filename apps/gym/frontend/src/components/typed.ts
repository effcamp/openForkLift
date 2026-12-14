// The shared controls a TypeScript screen uses, with their props written down. They are still
// JavaScript (ui.jsx, Icon.jsx, EmptyState.jsx), and tsc reads every prop a JavaScript component
// destructures as required; this says which ones really are. Goes when those files move to
// TypeScript (apps/gym/docs/dev/TYPESCRIPT.md).
import type { ButtonHTMLAttributes, ChangeEvent, InputHTMLAttributes, JSX, ReactNode, TextareaHTMLAttributes } from 'react'
import * as ui from './ui.jsx'
import IconJs from './Icon.jsx'
import EmptyStateJs from './EmptyState.jsx'

type Component<P> = (props: P) => JSX.Element | null

export const Button = ui.Button as unknown as Component<ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'plain' | 'primary' | 'ghost' | 'danger' | 'tinted'
  size?: 'xs' | 'sm'
  icon?: string
  trailingIcon?: string
  children?: ReactNode
}>

export const NumberField = ui.NumberField as unknown as Component<Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: number | null
  onChange: (v: number | null) => void
  decimal?: boolean
  nullable?: boolean
  fit?: boolean
}>

export const SearchField = ui.SearchField as unknown as Component<Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> & {
  value: string
  onChange: (e: ChangeEvent<HTMLInputElement>) => void
  onClear: () => void
}>

export const Icon = IconJs as unknown as Component<{ name: string; className?: string }>

export const EmptyState = EmptyStateJs as unknown as Component<{ icon?: string; title?: ReactNode; text?: ReactNode; children?: ReactNode; className?: string }>

export const TextField = ui.TextField as unknown as Component<InputHTMLAttributes<HTMLInputElement>>

export const TextArea = ui.TextArea as unknown as Component<TextareaHTMLAttributes<HTMLTextAreaElement>>

export const Section = ui.Section as unknown as Component<{ title?: ReactNode; footer?: ReactNode; children?: ReactNode; className?: string }>

export const Segmented = ui.Segmented as unknown as <V extends string>(props: {
  options: { value: V; label?: ReactNode; icon?: string }[]
  value: V
  onChange: (v: V) => void
  className?: string
  ariaLabelledby?: string
  of?: string
}) => JSX.Element
