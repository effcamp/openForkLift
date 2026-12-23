// The barcode in a product's form (views/OwnFood.tsx, views/SupplementEdit.tsx): typed, or read with the
// button beside it, which changes nothing else in the form.
import { t } from '@forklift/core/i18n'
import { canonicalBarcode, digitsOnly } from '../lib/food-barcode.ts'
import type { Typed } from '../lib/label-scan.ts'
import { useBarcodeScan } from '../lib/use-barcode-scan.ts'
import Icon from './Icon.tsx'
import { TextField } from './ui.tsx'

/** `value` and what `onChange` gets are digits, '' for none. `id` ties the row's label to the field. */
export function BarcodeField({
  id,
  value,
  form,
  onChange
}: {
  id: string
  value: string
  /** all that is typed in the form, kept while the scanner is open */
  form: Typed
  onChange: (digits: string) => void
}) {
  // spelled out here, where the format is known: a UPC-E can look like an EAN-8
  const { camera, busy, read } = useBarcodeScan(
    (code, format) => onChange(canonicalBarcode(code, format) ?? digitsOnly(code)),
    form
  )
  return (
    <>
      <TextField
        id={id}
        className="food-form-in"
        value={value}
        inputMode="numeric"
        maxLength={20}
        placeholder={t('Optional')}
        onChange={e => onChange(digitsOnly(e.target.value))}
      />
      <button
        type="button"
        className="iconbtn food-form-scan"
        aria-label={camera ? t('Scan a barcode') : t('Read the barcode from a picture')}
        disabled={busy}
        onClick={read}
      >
        <Icon name={camera ? 'barcode' : 'image'} />
      </button>
    </>
  )
}
