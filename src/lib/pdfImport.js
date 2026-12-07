// PDF -> slides (Google Slides "Download as PDF", Google Docs PDF, any PDF).
// Each page becomes one picture slide at its own page size; the page's text becomes the
// slide title/body so devotionals and the remote list still have words to work with.
let pdfjsP = null
async function pdfjs() {
  if (!pdfjsP) {
    pdfjsP = Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([lib, worker]) => {
      lib.GlobalWorkerOptions.workerSrc = worker.default
      return lib
    })
  }
  return pdfjsP
}

const MAX_SIDE = 1600

export async function pdfToSlides(arrayBuffer, onProgress = () => {}) {
  const lib = await pdfjs()
  const doc = await lib.getDocument({ data: new Uint8Array(arrayBuffer), isEvalSupported: false }).promise
  const slides = []
  for (let n = 1; n <= doc.numPages; n++) {
    onProgress(n, doc.numPages)
    const page = await doc.getPage(n)
    const base = page.getViewport({ scale: 1 }) // PDF points (1/72 in), same unit as the slide stage
    const scale = Math.min(MAX_SIDE / Math.max(base.width, base.height), 3)
    const vp = page.getViewport({ scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: ctx, viewport: vp }).promise
    const src = canvas.toDataURL('image/jpeg', 0.82)
    let lines = []
    try {
      const tc = await page.getTextContent()
      let line = '', lastY = null
      for (const it of tc.items) {
        const y = it.transform?.[5]
        if (lastY !== null && Math.abs(y - lastY) > 2 && line.trim()) { lines.push(line.trim()); line = '' }
        line += it.str + (it.hasEOL ? '\n' : '')
        lastY = y
        if (it.hasEOL && line.trim()) { lines.push(line.trim()); line = '' }
      }
      if (line.trim()) lines.push(line.trim())
      lines = lines.map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
    } catch {}
    const layout = { w: Math.round(base.width), h: Math.round(base.height) }
    slides.push({
      id: `s${n - 1}`, title: lines[0] || `Page ${n}`, body: lines.slice(1).join('\n'), notes: '', images: [], layout, bg: { type: 'color', color: '#ffffff' },
      elements: [{ kind: 'image', x: 0, y: 0, w: layout.w, h: layout.h, rot: 0, src }], edited: false, fromPdf: true
    })
    page.cleanup()
  }
  await doc.destroy()
  return slides
}
