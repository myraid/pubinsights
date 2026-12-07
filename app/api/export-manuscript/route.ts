import { NextRequest, NextResponse } from 'next/server'
import { adminDb } from '@/app/lib/firebase/admin'
import { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, NumberFormat } from 'docx'
import { htmlToDocxParagraphs } from '@/app/lib/export/html-to-docx'
import { requireUser } from '@/app/lib/auth/require-user'
import { draftChapterContent } from '@/app/lib/manuscript/progress'

export const maxDuration = 30

export async function POST(req: NextRequest) {
  try {
    const uid = await requireUser(req)
    if (uid instanceof NextResponse) return uid

    const { projectId, manuscriptId, draft } = await req.json()

    if (!projectId || !manuscriptId) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }

    const basePath = `projects/${projectId}/manuscripts/${manuscriptId}`

    const projectDoc = await adminDb.doc(`projects/${projectId}`).get()
    if (!projectDoc.exists || projectDoc.data()!.userId !== uid) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    // Read manuscript
    const msDoc = await adminDb.doc(basePath).get()
    if (!msDoc.exists) {
      return NextResponse.json({ error: 'Manuscript not found' }, { status: 404 })
    }
    const ms = msDoc.data()!

    if (ms.status !== 'complete' && !draft) {
      return NextResponse.json(
        { error: 'Manuscript must be complete to export. Pass draft: true for partial export.' },
        { status: 403 }
      )
    }

    // Read chapters
    const chapSnap = await adminDb
      .collection(`${basePath}/chapters`)
      .orderBy('chapterNumber', 'asc')
      .get()

    // Get author name from user profile
    const userDoc = await adminDb.doc(`users/${uid}`).get()
    const authorName = userDoc.exists ? (userDoc.data()?.displayName || 'Author') : 'Author'

    const bookTitle = ms.outlineSnapshot?.Title || ms.title

    // Build chapter sections. A draft also includes the written sections of
    // unfinished chapters; the final export takes finished chapters only.
    const chapters = await Promise.all(
      chapSnap.docs.map(async (d) => {
        const ch = d.data()
        if (ch.status === 'complete') return { ch, body: draftChapterContent(ch as { status: string; content?: string }, []) }
        if (!draft) return { ch, body: null }
        const secSnap = await d.ref.collection('sections').get()
        const sections = secSnap.docs.map((s) => s.data() as { sectionNumber: number; status: string; content?: string })
        return { ch, body: draftChapterContent(ch as { status: string; content?: string }, sections) }
      })
    )

    const chapterSections = chapters
      .filter((c): c is { ch: typeof c.ch; body: NonNullable<typeof c.body> } => c.body !== null)
      .map(({ ch, body }) => ({
        properties: {},
        children: [
          new Paragraph({
            children: [
              new TextRun({ text: `Chapter ${ch.chapterNumber}: ${ch.title}`, bold: true, size: 48, font: 'Georgia' }),
              ...(body.draftNote ? [new TextRun({ text: ` (${body.draftNote})`, italics: true, size: 28, font: 'Georgia', color: '999999' })] : []),
            ],
            heading: HeadingLevel.HEADING_1,
            pageBreakBefore: true,
            spacing: { after: 400 },
          }),
          ...htmlToDocxParagraphs(body.content),
        ],
      }))

    // Title page
    const titleSection = {
      properties: {},
      children: [
        new Paragraph({ spacing: { before: 3000 } }),
        new Paragraph({
          children: [new TextRun({ text: bookTitle, bold: true, size: 72, font: 'Georgia' })],
          alignment: AlignmentType.CENTER,
        }),
        new Paragraph({ spacing: { before: 400 } }),
        new Paragraph({
          children: [new TextRun({ text: authorName, size: 36, font: 'Georgia' })],
          alignment: AlignmentType.CENTER,
        }),
        ...(draft ? [
          new Paragraph({ spacing: { before: 800 } }),
          new Paragraph({
            children: [new TextRun({ text: 'DRAFT', bold: true, size: 28, font: 'Georgia', color: '999999' })],
            alignment: AlignmentType.CENTER,
          }),
        ] : []),
      ],
    }

    const doc = new Document({
      styles: {
        default: {
          document: {
            run: { font: 'Georgia', size: 24 },
            paragraph: { spacing: { after: 200, line: 360 } },
          },
        },
      },
      numbering: {
        config: [
          {
            reference: 'bullet-list',
            levels: [{ level: 0, format: NumberFormat.BULLET, text: '\u2022', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }],
          },
          {
            reference: 'ordered-list',
            levels: [{ level: 0, format: NumberFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }],
          },
        ],
      },
      sections: [titleSection, ...chapterSections],
    })

    const buffer = await Packer.toBuffer(doc)
    const filename = bookTitle.replace(/[^a-zA-Z0-9]/g, '-').replace(/-+/g, '-')

    return new NextResponse(buffer, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${filename}.docx"`,
      },
    })
  } catch (error) {
    const requestId = crypto.randomUUID()
    console.error('[export-manuscript]', requestId, error)
    return NextResponse.json(
      { error: 'Failed to export manuscript', requestId },
      { status: 500 }
    )
  }
}
