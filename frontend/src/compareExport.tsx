import { renderToStaticMarkup } from 'react-dom/server'
import { strToU8, zipSync } from 'fflate'
import { FlowDrawing, prepareFlowPreview } from './components/FlowCompareSvg'
import { dataUrlToBytes } from './download'
import type { CompareOutcome } from './compareGenerate'
import type { CompareReport } from './compareReview'
import type { FlowLayout } from './flowLayout'
import type { AppCopy } from './locales/appCopy.types'

type Preview = { outcome: CompareOutcome; layout?: FlowLayout }

export function reportText(report: CompareReport, copy: AppCopy['compare'], label: (kind: CompareOutcome['kind']) => string, version?: string) {
  const scope = Object.keys(report.diagrams).map(kind => label(kind as CompareOutcome['kind'])).join(' · ')
  const lines = [copy.review, scope, report.partial ? copy.partial : '']
  if (version) lines.unshift(version)
  if (!report.partial && !report.findings.length) lines.push(copy.clear)
  for (const item of report.findings) {
    lines.push('', item.needsReview ? copy.needsReview : copy[item.category], item.reason, '“' + item.source + '”')
    for (const evidence of item.evidence) {
      const row = evidence.row === null ? copy.absent : report.diagrams[evidence.kind]?.[evidence.row - 1]
      lines.push(label(evidence.kind) + ' · ' + row)
    }
  }
  return lines.join('\n')
}

export async function buildArchive(previews: Preview[], text: string, report: string | undefined, signal: AbortSignal) {
  const files: Record<string, Uint8Array> = { 'requirements.txt': strToU8(text) }
  if (report) files['review.txt'] = strToU8(report)
  for (const { outcome, layout } of previews) {
    signal.throwIfAborted()
    if (outcome.kind === 'flow') {
      const drawing = layout ?? await prepareFlowPreview(outcome.spec, signal, outcome.style?.fontSize, outcome.positions)
      if (drawing.nodes.length !== outcome.spec.nodes.length || drawing.edges.length !== outcome.spec.edges.length) {
        throw new Error('Incomplete layout')
      }
      const svg = renderToStaticMarkup(<FlowDrawing flow={outcome.spec} layout={drawing} title={outcome.spec.title} style={outcome.style} />)
      files['flow.svg'] = strToU8(svg)
    } else {
      const { bytes, mime } = dataUrlToBytes(outcome.result.overview.url)
      if (mime !== 'image/png' || !bytes.length) throw new Error('Invalid image')
      files[outcome.kind + '.png'] = bytes
    }
  }
  signal.throwIfAborted()
  return zipSync(files, { level: 0 })
}
