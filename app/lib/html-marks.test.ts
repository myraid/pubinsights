import { describe, expect, it } from 'vitest'
import { findHtmlRangeForPlainText, htmlToPreviewText, stripHighlightMarks } from './html-marks'

describe('stripHighlightMarks', () => {
  it('removes mark tags and keeps their text', () => {
    expect(stripHighlightMarks('<p>a <mark data-color="x">b</mark> c</p>')).toBe('<p>a b c</p>')
  })

  it('handles empty input', () => {
    expect(stripHighlightMarks('')).toBe('')
  })
})

describe('htmlToPreviewText', () => {
  it('flattens blocks to single-spaced text and decodes entities', () => {
    expect(htmlToPreviewText('<h1>Title</h1><p>Tom &amp; Jerry</p><p>Next</p>')).toBe('Title Tom & Jerry Next')
  })

  it('drops a leading title and its separator', () => {
    expect(htmlToPreviewText('<p>My Book: the story</p>', 'My Book')).toBe('the story')
  })
})

describe('findHtmlRangeForPlainText', () => {
  it('finds text split across tags', () => {
    const html = '<p>Hello <b>big</b> world</p>'
    const r = findHtmlRangeForPlainText(html, 'Hello big world')
    expect(r).toEqual({ startIdx: 3, endIdx: html.indexOf('</p>') })
  })

  it('returns null when not found or empty', () => {
    expect(findHtmlRangeForPlainText('<p>abc</p>', 'xyz')).toBeNull()
    expect(findHtmlRangeForPlainText('<p>abc</p>', '  ')).toBeNull()
  })
})
