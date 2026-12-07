// Test fixtures built the way Google Slides / Google Docs / Drive save files (no binaries in git).
//  googleSlidesPptx(): File > Download > Microsoft PowerPoint. Google's package has no docProps/ or
//    tableStyles.xml, names shapes "Google Shape;N;pM", always writes a notes slide per slide, and embeds
//    fonts as .odttf parts.
//  googleSlidesPdf(): File > Download > PDF (Skia/PDF producer, one 720x405 pt page per slide).
//  gslidesShortcut(): what Google Drive for desktop saves for a native Slides file (.gslides JSON).
import JSZip from 'jszip'

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rels = items => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const sp = (id, slideNo, type, x, y, cx, cy, paras) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Google Shape;${id};p${slideNo}"/><p:cNvSpPr txBox="1"><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr spcFirstLastPara="1" wrap="square" lIns="91425" tIns="91425" rIns="91425" bIns="91425" anchor="b" anchorCtr="0"><a:noAutofit/></a:bodyPr><a:lstStyle/>${paras.map(t => `<a:p><a:pPr marL="0" lvl="0" indent="0" algn="l" rtl="0"><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/></a:pPr><a:r><a:rPr lang="en"/><a:t>${esc(t)}</a:t></a:r><a:endParaRPr/></a:p>`).join('')}</p:txBody></p:sp>`
const tree = inner => `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name="Shape 1"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${inner}</p:spTree>`

const THEME = `${XML}<a:theme ${NS} name="Simple Light"><a:themeElements><a:clrScheme name="Simple Light"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="595959"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="4285F4"/></a:accent1><a:accent2><a:srgbClr val="212121"/></a:accent2><a:accent3><a:srgbClr val="78909C"/></a:accent3><a:accent4><a:srgbClr val="FFAB40"/></a:accent4><a:accent5><a:srgbClr val="0097A7"/></a:accent5><a:accent6><a:srgbClr val="EEFF41"/></a:accent6><a:hlink><a:srgbClr val="0097A7"/></a:hlink><a:folHlink><a:srgbClr val="0097A7"/></a:folHlink></a:clrScheme><a:fontScheme name="Simple Light"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface="Arial"/><a:cs typeface="Arial"/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="25400"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="38100"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`
const TXSTYLE = '<a:lvl1pPr marR="0" lvl="0" algn="l" rtl="0"><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="dk1"/></a:solidFill><a:latin typeface="Arial"/></a:defRPr></a:lvl1pPr>'
const MASTER = `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></p:bgPr></p:bg>${tree(sp(5, 0, 'title', 311700, 445025, 8520600, 572700, []) + sp(6, 0, 'body', 311700, 1152475, 8520600, 3416400, []))}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="dk2" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483659" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${TXSTYLE}</p:titleStyle><p:bodyStyle>${TXSTYLE}</p:bodyStyle><p:otherStyle>${TXSTYLE}</p:otherStyle></p:txStyles></p:sldMaster>`
const LAYOUT = `${XML}<p:sldLayout ${NS} matchingName="Title and body" type="tx"><p:cSld name="TITLE_AND_BODY">${tree(sp(10, 0, 'title', 311700, 445025, 8520600, 572700, []) + sp(11, 0, 'body', 311700, 1152475, 8520600, 3416400, []))}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`
const NOTES_MASTER = `${XML}<p:notesMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></p:bgPr></p:bg>${tree('')}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="dk2" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:notesMaster>`

export const SLIDES = [
  { title: 'Peace on the Family Front', body: ['Camp Carroll Chapel', 'Ephesians 5:22-6:4'], notes: 'Welcome everyone. Read Ephesians 5:22 together.' },
  { title: 'Submit to One Another', body: ['Ephesians 5:21', 'Out of reverence for Christ'], notes: 'Pause here for the reading.\nThen ask the question.' }
]

export async function googleSlidesPptx(slides = SLIDES) {
  const zip = new JSZip()
  const n = slides.length
  const ct = [
    '<Default ContentType="application/xml" Extension="xml"/>',
    '<Default ContentType="application/vnd.openxmlformats-officedocument.obfuscatedFont" Extension="odttf"/>',
    '<Default ContentType="application/vnd.openxmlformats-package.relationships+xml" Extension="rels"/>',
    ...slides.map((_, i) => `<Override ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml" PartName="/ppt/notesSlides/notesSlide${i + 1}.xml"/>`),
    '<Override ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml" PartName="/ppt/slideLayouts/slideLayout1.xml"/>',
    '<Override ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml" PartName="/ppt/slideMasters/slideMaster1.xml"/>',
    ...slides.map((_, i) => `<Override ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml" PartName="/ppt/slides/slide${i + 1}.xml"/>`),
    '<Override ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml" PartName="/ppt/notesMasters/notesMaster1.xml"/>',
    '<Override ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml" PartName="/ppt/presentation.xml"/>',
    '<Override ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml" PartName="/ppt/presProps.xml"/>',
    '<Override ContentType="application/vnd.openxmlformats-officedocument.theme+xml" PartName="/ppt/theme/theme1.xml"/>',
    '<Override ContentType="application/vnd.openxmlformats-officedocument.theme+xml" PartName="/ppt/theme/theme2.xml"/>'
  ]
  // Google writes the parts in this order and leaves out docProps/ and ppt/tableStyles.xml.
  zip.file('ppt/theme/theme1.xml', THEME)
  zip.file('ppt/theme/theme2.xml', THEME)
  zip.file('ppt/notesMasters/notesMaster1.xml', NOTES_MASTER)
  zip.file('ppt/notesMasters/_rels/notesMaster1.xml.rels', rels([['rId1', 'theme', '../theme/theme1.xml']]))
  slides.forEach((s, i) => {
    zip.file(`ppt/notesSlides/notesSlide${i + 1}.xml`, `${XML}<p:notes ${NS}><p:cSld>${tree(sp(100 + i, i + 1, 'sldImg', 381300, 685800, 6096075, 3429000, []) + sp(110 + i, i + 1, 'body', 685800, 4343400, 5486400, 4114800, s.notes.split('\n')))}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`)
    zip.file(`ppt/notesSlides/_rels/notesSlide${i + 1}.xml.rels`, rels([['rId1', 'notesMaster', '../notesMasters/notesMaster1.xml']]))
  })
  zip.file('ppt/slideLayouts/slideLayout1.xml', LAYOUT)
  zip.file('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]))
  zip.file('ppt/slideMasters/slideMaster1.xml', MASTER)
  zip.file('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'theme', '../theme/theme2.xml']]))
  slides.forEach((s, i) => {
    zip.file(`ppt/slides/slide${i + 1}.xml`, `${XML}<p:sld ${NS}><p:cSld>${tree(sp(54 + i * 2, i + 1, 'title', 311700, 744575, 8520600, 2052600, [s.title]) + sp(55 + i * 2, i + 1, 'body', 311700, 2834125, 8520600, 792600, s.body))}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`)
    zip.file(`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'notesSlide', '../notesSlides/notesSlide' + (i + 1) + '.xml']]))
  })
  zip.file('ppt/fonts/Inter-regular.fntdata', 'not-a-real-font')
  zip.file('ppt/presentation.xml', `${XML}<p:presentation ${NS} saveSubsetFonts="1" autoCompressPictures="0" strictFirstAndLastChars="0"><p:sldMasterIdLst><p:sldMasterId id="2147483659" r:id="rId4"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId5"/></p:notesMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${6 + i}"/>`).join('')}</p:sldIdLst><p:sldSz cy="5143500" cx="9144000"/><p:notesSz cx="6858000" cy="9144000"/><p:embeddedFontLst><p:embeddedFont><p:font typeface="Inter"/><p:regular r:id="rId${6 + n}"/></p:embeddedFont></p:embeddedFontLst><p:defaultTextStyle>${TXSTYLE}</p:defaultTextStyle></p:presentation>`)
  zip.file('ppt/presProps.xml', `${XML}<p:presentationPr ${NS}/>`)
  zip.file('ppt/_rels/presentation.xml.rels', rels([
    ['rId1', 'theme', 'theme/theme2.xml'], ['rId2', 'presProps', 'presProps.xml'], ['rId4', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId5', 'notesMaster', 'notesMasters/notesMaster1.xml'],
    ...slides.map((_, i) => [`rId${6 + i}`, 'slide', `slides/slide${i + 1}.xml`]), [`rId${6 + n}`, 'font', 'fonts/Inter-regular.fntdata']
  ]))
  zip.file('_rels/.rels', rels([['rId1', 'officeDocument', 'ppt/presentation.xml']]))
  zip.file('[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${ct.join('')}</Types>`)
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}

// Minimal but valid PDF the way Google writes it: %PDF-1.4, Skia/PDF producer, 720x405 pt pages with text.
export function googleSlidesPdf(slides = SLIDES) {
  const objs = []
  const add = s => { objs.push(s); return objs.length }
  const catalog = add(null), pages = add(null), font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const kids = []
  for (const s of slides) {
    const lines = [s.title, ...s.body]
    const stream = `BT /F1 28 Tf 40 330 Td (${lines[0].replace(/[()\\]/g, '\\$&')}) Tj ET\n` + lines.slice(1).map((l, i) => `BT /F1 16 Tf 40 ${280 - i * 24} Td (${l.replace(/[()\\]/g, '\\$&')}) Tj ET`).join('\n')
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
    kids.push(add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 720 405] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`))
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`
  objs[pages - 1] = `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`
  const info = add('<< /Producer (Skia/PDF m131 Google Docs Renderer) /Title (Peace on the Family Front) >>')
  let out = '%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n'
  const offs = []
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Uint8Array.from(out, c => c.charCodeAt(0) & 0xff)
}

export function gslidesShortcut(id = '1EAYk18WDjIG-zp_0vLm3CsfQh_i8eXc67Jo2O9C6Vuc') {
  return new TextEncoder().encode(JSON.stringify({ '': 'WARNING! DO NOT EDIT THIS FILE! ANY CHANGES MADE WILL BE LOST!', doc_id: id, resource_key: '', email: 'someone@example.com' }))
}

export async function googleDocsDocx() {
  const zip = new JSZip()
  zip.file('[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`)
  zip.file('word/document.xml', `${XML}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Sermon notes</w:t></w:r></w:p></w:body></w:document>`)
  return zip.generateAsync({ type: 'uint8array' })
}
