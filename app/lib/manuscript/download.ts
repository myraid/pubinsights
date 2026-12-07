import { authedFetch } from '@/app/lib/authed-fetch'

/**
 * Download a manuscript as Word. An unfinished book downloads as a draft, which
 * includes the written sections of unfinished chapters. Throws when the export fails.
 */
export async function downloadManuscriptDocx(
  projectId: string,
  manuscript: { id: string; title: string; status: string }
): Promise<void> {
  const res = await authedFetch('/api/export-manuscript', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      projectId,
      manuscriptId: manuscript.id,
      draft: manuscript.status !== 'complete',
    }),
  })
  if (!res.ok) throw new Error('Export failed')
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${manuscript.title}${manuscript.status === 'complete' ? '' : ' (draft)'}.docx`
  a.click()
  URL.revokeObjectURL(url)
}
