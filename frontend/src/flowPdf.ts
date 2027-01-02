/** Build a one-page PDF that embeds a JPEG of the current flowchart preview. */

function concat(parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function encode(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

export function jpegToPdf(jpeg: Uint8Array, pixelWidth: number, pixelHeight: number): Blob {
  const pageWidth = Math.max(1, pixelWidth)
  const pageHeight = Math.max(1, pixelHeight)
  const objects: Uint8Array[] = []
  const add = (body: Uint8Array) => {
    objects.push(body)
  }
  add(encode('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'))
  add(encode('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'))
  add(encode(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Contents 4 0 R /Resources << /XObject << /Im0 5 0 R >> >> >>\nendobj\n`,
  ))
  const content = `q ${pageWidth} 0 0 ${pageHeight} 0 0 cm /Im0 Do Q\n`
  add(encode(`4 0 obj\n<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj\n`))
  add(concat([
    encode(`5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`),
    jpeg,
    encode('\nendstream\nendobj\n'),
  ]))

  const header = encode('%PDF-1.4\n')
  const offsets = [0]
  let cursor = header.length
  for (const object of objects) {
    offsets.push(cursor)
    cursor += object.length
  }
  const xrefStart = cursor
  const xref = [
    'xref',
    `0 ${objects.length + 1}`,
    '0000000000 65535 f ',
    ...offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    'startxref',
    String(xrefStart),
    '%%EOF',
    '',
  ].join('\n')
  return new Blob([concat([header, ...objects, encode(xref)])], { type: 'application/pdf' })
}

export async function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((value) => (value ? resolve(value) : reject(new Error('jpeg'))), 'image/jpeg', 0.92)
  })
  return new Uint8Array(await blob.arrayBuffer())
}
