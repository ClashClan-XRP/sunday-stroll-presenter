// Regression: files saved from Google failed with "Could not parse PPTX: Can't find end of central directory".
import test from 'node:test'
import assert from 'node:assert/strict'
import { parse } from 'pptxtojson/dist/index.js'
import { detectFormat, unsupportedMessage, readShortcut } from './importFile.js'
import { fallbackSlides } from './pptxFallback.js'
import { uploadErrorMessage, friendlyError } from './uploadError.js'
import { googleSlidesPptx, googleSlidesPdf, gslidesShortcut, googleDocsDocx, SLIDES } from './fixtures/googleExports.mjs'
import { parseGoogleLink } from '../../worker/index.js'

const ab = u8 => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength)

test('root cause: the old upload sent a Google PDF straight to the PPTX parser', async () => {
  const pdf = googleSlidesPdf()
  await assert.rejects(() => parse(ab(pdf)), /end of central directory/)
})

test('a Google Slides PDF download is detected as PDF, not handed to the PPTX parser', () => {
  assert.equal(detectFormat(googleSlidesPdf(), 'Peace on the Family Front.pdf').kind, 'pdf')
})

test('a Google Slides .pptx download is detected and parses with notes', async () => {
  const pptx = await googleSlidesPptx()
  assert.equal(detectFormat(pptx, 'Peace on the Family Front.pptx').kind, 'pptx')
  const res = await parse(ab(pptx))
  assert.equal(res.slides.length, SLIDES.length)
  assert.match(res.slides[0].note, /Read Ephesians 5:22 together/)
  const texts = JSON.stringify(res.slides[1].elements)
  assert.match(texts, /Submit(&nbsp;| )to(&nbsp;| )One/)
})

test('text-and-notes fallback reads a Google .pptx in slide order', async () => {
  const slides = await fallbackSlides(ab(await googleSlidesPptx()))
  assert.deepEqual(slides.map(s => s.title), SLIDES.map(s => s.title))
  assert.equal(slides[1].notes, 'Pause here for the reading.\nThen ask the question.')
  assert.equal(slides[0].body, 'Camp Carroll Chapel\nEphesians 5:22-6:4')
  assert.deepEqual(slides[0].layout, { w: 720, h: 405 })
})

test('a Drive-for-desktop .gslides shortcut becomes a Google link import', () => {
  const f = detectFormat(gslidesShortcut(), 'Sermon.gslides')
  assert.equal(f.kind, 'shortcut')
  assert.equal(f.url, 'https://docs.google.com/presentation/d/1EAYk18WDjIG-zp_0vLm3CsfQh_i8eXc67Jo2O9C6Vuc/edit')
  assert.equal(readShortcut(new TextEncoder().encode('{"doc_id":"abc","resource_id":"document:abc"}'), 'x.gdoc').docKind, 'docs')
})

test('a Google Docs .docx gets a clear message instead of "Could not parse PPTX"', async () => {
  const f = detectFormat(await googleDocsDocx(), 'Sermon notes.docx')
  assert.equal(f.kind, 'docx')
  const msg = uploadErrorMessage(friendlyError(unsupportedMessage(f.kind, 'Sermon notes.docx')))
  assert.match(msg, /Word \/ Google Docs document/)
  assert.equal(msg.includes('Could not parse PPTX'), false)
})

test('Google share links are recognised for Slides, Docs and Drive files', () => {
  assert.deepEqual(parseGoogleLink('https://docs.google.com/presentation/d/1EAYk18WDjIG-zp_0vLm3CsfQh_i8eXc67Jo2O9C6Vuc/edit?usp=sharing'), { kind: 'slides', id: '1EAYk18WDjIG-zp_0vLm3CsfQh_i8eXc67Jo2O9C6Vuc', published: false })
  assert.equal(parseGoogleLink('https://docs.google.com/document/d/1abcdefghijklmnopqrstuvwxyz/edit').kind, 'docs')
  assert.equal(parseGoogleLink('https://drive.google.com/file/d/1abcdefghijklmnopqrstuvwxyz/view?usp=drive_link').kind, 'drive')
  assert.equal(parseGoogleLink('https://example.com/presentation/d/x'), null)
})
