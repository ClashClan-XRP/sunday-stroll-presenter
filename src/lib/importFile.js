// Works out what kind of file was uploaded before any parser touches it.
// Root cause of the "parsing error" on files saved from Google: the upload handed every file to the
// PPTX (zip) parser. A Google Slides/Docs "Download as PDF", a Google Docs .docx, or the .gslides/.gdoc
// shortcut that Google Drive for desktop saves are not PPTX, so JSZip failed with
// "Can't find end of central directory : is this a zip file ?" and the app showed "Could not parse PPTX".
// Pure functions (no DOM) so they run in node tests.

export const ACCEPT = '.pptx,.pdf,.gslides,.gdoc,.docx,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation'

const startsWith = (u8, bytes) => bytes.every((b, i) => u8[i] === b)

// Central-directory file names in a zip, read without unzipping (enough to tell PPTX from DOCX/XLSX).
export function zipEntryNames(u8) {
  const names = []
  // find End Of Central Directory (signature 0x06054b50) scanning backwards
  let eocd = -1
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (u8[i] === 0x50 && u8[i + 1] === 0x4b && u8[i + 2] === 0x05 && u8[i + 3] === 0x06) { eocd = i; break }
  }
  if (eocd < 0) return names
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
  const count = dv.getUint16(eocd + 10, true)
  let p = dv.getUint32(eocd + 16, true)
  const dec = new TextDecoder()
  for (let n = 0; n < count && p + 46 <= u8.length; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true)
    names.push(dec.decode(u8.subarray(p + 46, p + 46 + nameLen)))
    p += 46 + nameLen + extraLen + commentLen
  }
  return names
}

// Google Drive for desktop "files" for native Google docs are small JSON shortcuts: {"doc_id": "...", "url": "...", ...}
export function readShortcut(u8, name = '') {
  if (u8.length > 64 * 1024) return null
  let text
  try { text = new TextDecoder().decode(u8).trim() } catch { return null }
  if (!text.startsWith('{')) return null
  try {
    const o = JSON.parse(text)
    const id = o.doc_id || o.resource_id?.split(':').pop()
    if (!id) return null
    const docs = /\.gdoc$/i.test(name) || /^document:/.test(o.resource_id || '') || /\/document\//.test(o.url || '')
    return { id, url: o.url || (docs ? `https://docs.google.com/document/d/${id}/edit` : `https://docs.google.com/presentation/d/${id}/edit`), docKind: docs ? 'docs' : 'slides' }
  } catch { return null }
}

// -> { kind: 'pptx' | 'pdf' | 'shortcut' | 'docx' | 'xlsx' | 'ppt-legacy' | 'key' | 'unknown', ... }
export function detectFormat(input, name = '') {
  const u8 = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (startsWith(u8, [0x25, 0x50, 0x44, 0x46])) return { kind: 'pdf' } // %PDF
  // some PDF writers put a few bytes before %PDF
  if (u8.length > 8 && new TextDecoder().decode(u8.subarray(0, 1024)).includes('%PDF-')) return { kind: 'pdf' }
  if (startsWith(u8, [0x50, 0x4b, 0x03, 0x04]) || startsWith(u8, [0x50, 0x4b, 0x05, 0x06])) {
    const names = zipEntryNames(u8)
    if (names.some(n => n === 'ppt/presentation.xml')) return { kind: 'pptx' }
    if (names.some(n => n === 'word/document.xml')) return { kind: 'docx' }
    if (names.some(n => n === 'xl/workbook.xml')) return { kind: 'xlsx' }
    if (names.some(n => /^Index\/|\.iwa$/.test(n))) return { kind: 'key' }
    if (names.some(n => n === 'content.xml')) return { kind: 'odp' }
    return /\.pptx$/i.test(name) ? { kind: 'pptx' } : { kind: 'unknown' }
  }
  if (startsWith(u8, [0xd0, 0xcf, 0x11, 0xe0])) return { kind: 'ppt-legacy' } // old binary .ppt
  const sc = readShortcut(u8, name)
  if (sc) return { kind: 'shortcut', ...sc }
  return { kind: 'unknown' }
}

export function unsupportedMessage(kind, name = 'This file') {
  switch (kind) {
    case 'docx': return `${name} is a Word / Google Docs document, not slides. In Google Docs use File > Download > PDF, or paste the Doc's share link under "Import from Google".`
    case 'xlsx': return `${name} is a spreadsheet. Upload slides as .pptx or .pdf.`
    case 'ppt-legacy': return `${name} is an old .ppt file. Open it in PowerPoint or Google Slides and save as .pptx (or PDF), then upload again.`
    case 'key': return `${name} is a Keynote file. In Keynote use File > Export To > PowerPoint (or PDF), then upload again.`
    case 'odp': return `${name} is an OpenDocument presentation. Save it as .pptx or .pdf, then upload again.`
    default: return `${name} isn't a PowerPoint (.pptx) or PDF file. In Google Slides use File > Download > Microsoft PowerPoint (.pptx) or PDF, or paste the share link under "Import from Google".`
  }
}
