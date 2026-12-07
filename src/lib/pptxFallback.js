// Text-only PPTX reader used when the full layout parser (pptxtojson) throws on a deck.
// Keeps every slide's text and speaker notes, so a deck with one odd shape still uploads.
import JSZip from 'jszip'

const textOf = xml => {
  const paras = xml.split(/<\/a:p>/).map(p => [...p.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map(m => m[1]).join('')).map(decode).map(s => s.trim()).filter(Boolean)
  return paras
}
const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&')

export async function fallbackSlides(arrayBuffer) {
  const zip = await JSZip.loadAsync(arrayBuffer)
  const pres = await zip.file('ppt/presentation.xml')?.async('string') || ''
  // Google writes cy before cx (<p:sldSz cy="5143500" cx="9144000"/>), so read each attribute on its own
  const sz = /<p:sldSz\b[^>]*>/.exec(pres)?.[0] || ''
  const cx = Number(/\bcx="(\d+)"/.exec(sz)?.[1]), cy = Number(/\bcy="(\d+)"/.exec(sz)?.[1])
  const layout = cx && cy ? { w: cx / 12700, h: cy / 12700 } : { w: 960, h: 540 }
  // slide order comes from presentation.xml (sldIdLst -> r:id -> target)
  const rels = await zip.file('ppt/_rels/presentation.xml.rels')?.async('string') || ''
  const target = Object.fromEntries([...rels.matchAll(/<Relationship[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)].map(m => [m[1], m[2]]))
  const relsAlt = Object.fromEntries([...rels.matchAll(/<Relationship[^>]*Target="([^"]+)"[^>]*Id="([^"]+)"/g)].map(m => [m[2], m[1]]))
  let order = [...pres.matchAll(/<p:sldId [^>]*r:id="([^"]+)"/g)].map(m => target[m[1]] || relsAlt[m[1]]).filter(Boolean).map(t => 'ppt/' + t.replace(/^\/?ppt\//, '').replace(/^\.\.\//, ''))
  if (!order.length) order = Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => +a.match(/(\d+)\.xml/)[1] - +b.match(/(\d+)\.xml/)[1])
  const slides = []
  for (let i = 0; i < order.length; i++) {
    const xml = await zip.file(order[i])?.async('string') || ''
    const lines = textOf(xml)
    const relName = order[i].replace('slides/slide', 'slides/_rels/slide') + '.rels'
    const srels = await zip.file(relName)?.async('string') || ''
    const noteT = /Target="\.\.\/notesSlides\/([^"]+)"/.exec(srels)?.[1]
    let notes = ''
    if (noteT) {
      const nx = await zip.file(`ppt/notesSlides/${noteT}`)?.async('string') || ''
      // notes placeholder is type="body"; slide-number placeholders are skipped
      const body = nx.split('<p:sp>').filter(sp => /type="body"/.test(sp)).join('')
      notes = textOf(body || '').join('\n')
    }
    slides.push({ id: `s${i}`, title: lines[0] || `Slide ${i + 1}`, body: lines.slice(1).join('\n'), notes, images: [], layout, bg: null, elements: [], edited: false, textOnly: true })
  }
  return slides
}
