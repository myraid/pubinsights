"use client"

import { useEffect, useState } from "react"
import { ArrowRight, Download, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { watchProjectManuscript } from "@/app/lib/firebase/services"
import { summarizeProgress, type ManuscriptProgress } from "@/app/lib/manuscript/progress"
import { downloadManuscriptDocx } from "@/app/lib/manuscript/download"
import { WORDS_PER_PAGE } from "@/app/lib/manuscript/length"
import { useNavigation } from "@/app/context/NavigationContext"
import type { ChapterDocument, Manuscript } from "@/app/types/firebase"

const BRAND = { deep: "#8400B8", primary: "#9900CC", bg: "#F5EEFF", gray: "#6E6E6E" } as const

type ChapterRow = ChapterDocument & { id: string }

export interface ProjectManuscript {
  manuscript: Manuscript
  chapters: ChapterRow[]
  progress: ManuscriptProgress
}

/** The project's manuscript with live progress, or null when it has none. */
export function useProjectManuscript(projectId: string | undefined): ProjectManuscript | null {
  const [value, setValue] = useState<ProjectManuscript | null>(null)

  useEffect(() => {
    setValue(null)
    if (!projectId) return
    return watchProjectManuscript(
      projectId,
      (v) => {
        if (!v) { setValue(null); return }
        const manuscript = v.manuscript as unknown as Manuscript
        const chapters = v.chapters as unknown as ChapterRow[]
        setValue({ manuscript, chapters, progress: summarizeProgress(manuscript, chapters) })
      },
      (e) => console.error("[my-projects] manuscript listener", e)
    )
  }, [projectId])

  return value
}

/** Short label for the project's data card, e.g. "42% · Ch 4". */
export function manuscriptCardLabel({ progress }: ProjectManuscript): string {
  if (!progress.current) return "Complete"
  return `${progress.percent}% · Ch ${progress.current.chapterNumber}`
}

function chapterState(ch: ChapterRow): string {
  if (ch.status === "complete") return `${ch.wordCount.toLocaleString()} words`
  if (ch.totalSections > 0) return `${ch.completedSections} of ${ch.totalSections} sections`
  return "Not started"
}

export default function ManuscriptPanel({ projectId, data }: { projectId: string; data: ProjectManuscript }) {
  const { openInBookWriter } = useNavigation()
  const [downloading, setDownloading] = useState(false)
  const { manuscript, chapters, progress } = data
  const complete = progress.current === null

  const handleDownload = async () => {
    setDownloading(true)
    try {
      await downloadManuscriptDocx(projectId, manuscript)
    } catch {
      toast.error("Failed to download the manuscript")
    } finally {
      setDownloading(false)
    }
  }

  return (
    <Card className="overflow-hidden" style={{ borderLeft: `3px solid ${BRAND.primary}` }}>
      <div className="px-6 py-4 border-b flex flex-wrap items-center justify-between gap-3" style={{ borderColor: "#EEE0F8", background: BRAND.bg }}>
        <div>
          <h3 className="font-semibold [font-family:var(--font-playfair,Georgia,serif)]" style={{ color: BRAND.deep }}>
            {manuscript.title}
          </h3>
          <p className="text-xs mt-0.5" style={{ color: BRAND.gray }}>
            {complete ? "Complete" : "In progress"}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={handleDownload} disabled={downloading}>
            {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            {complete ? "Download book (.docx)" : "Download draft (.docx)"}
          </Button>
          {!complete && (
            <Button size="sm" className="bg-purple-600 hover:bg-purple-700" onClick={() => openInBookWriter(projectId)}>
              Continue writing
              <ArrowRight className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      <div className="p-6 space-y-5 [font-family:var(--font-dm-sans,system-ui,sans-serif)]">
        <div>
          <div className="flex justify-between text-sm mb-1.5">
            <span className="font-medium text-gray-800">{progress.percent}% written</span>
            <span style={{ color: BRAND.gray }}>
              {progress.completedChapters} of {progress.totalChapters} chapters
            </span>
          </div>
          <div
            className="h-2 rounded-full overflow-hidden"
            style={{ background: "#EEE0F8" }}
            role="progressbar"
            aria-valuenow={progress.percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Manuscript progress"
          >
            <div className="h-full rounded-full bg-purple-600 transition-all" style={{ width: `${progress.percent}%` }} />
          </div>
          <p className="text-xs mt-2" style={{ color: BRAND.gray }}>
            {progress.wordsWritten.toLocaleString()} words in finished chapters
            {progress.targetWords
              ? ` · target ${progress.targetWords.toLocaleString()} words (about ${Math.round(progress.targetWords / WORDS_PER_PAGE)} pages)`
              : ""}
            {progress.current
              ? ` · now on chapter ${progress.current.chapterNumber}: ${progress.current.title}`
              : ""}
          </p>
        </div>

        <ol className="divide-y rounded-lg border" style={{ borderColor: "#EEE0F8" }}>
          {chapters.map((ch) => {
            const isCurrent = progress.current?.chapterNumber === ch.chapterNumber
            return (
              <li key={ch.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm" style={isCurrent ? { background: BRAND.bg } : undefined}>
                <span className={ch.status === "complete" ? "text-gray-800" : "text-gray-600"}>
                  <span className="text-gray-400 mr-2">{ch.chapterNumber}.</span>
                  {ch.title}
                </span>
                <span className="text-xs whitespace-nowrap" style={{ color: ch.status === "complete" ? BRAND.primary : BRAND.gray }}>
                  {chapterState(ch)}
                </span>
              </li>
            )
          })}
        </ol>
      </div>
    </Card>
  )
}
