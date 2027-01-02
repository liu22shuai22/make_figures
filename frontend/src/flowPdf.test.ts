import { describe, expect, it } from 'vitest'
import { jpegToPdf } from './flowPdf'

describe('flowchart PDF export', () => {
  it('embeds a JPEG into a one-page PDF', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
    const pdf = jpegToPdf(jpeg, 120, 80)
    const bytes = new Uint8Array(await pdf.arrayBuffer())
    const text = new TextDecoder().decode(bytes)
    expect(text.startsWith('%PDF-1.4')).toBe(true)
    expect(text).toContain('/Subtype /Image')
    expect(text).toContain('/Filter /DCTDecode')
    expect(text).toContain('/MediaBox [0 0 120 80]')
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
    expect(bytes.includes(0xff) && bytes.includes(0xd8)).toBe(true)
  })
})
