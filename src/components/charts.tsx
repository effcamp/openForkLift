'use client'
// The table view behind every chart, so nothing depends on colour or on hovering. The charts
// themselves are openGym's (LineChart.tsx, Heatmap.tsx).
import { useId } from 'react'

export function DataTable({ caption, columns, rows, summary }: { caption: string; columns: string[]; rows: (string | number)[][]; summary: string }) {
  const id = useId()
  return (
    <details className="mt-2">
      <summary className="small muted cursor-pointer select-none" aria-controls={id}>{summary}</summary>
      <div className="overflow-x-auto mt-2" id={id}>
        <table className="w-full text-[0.8125rem] num">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="muted text-start">{columns.map((c) => <th key={c} className="text-start font-normal py-1 pe-3">{c}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="hair">{r.map((c, j) => <td key={j} className="py-1 pe-3 whitespace-nowrap">{c}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}
