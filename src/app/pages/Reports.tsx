import { useState, useEffect, useMemo, useRef, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { Layout } from "../components/Layout"
import { Calendar } from "../components/ui/calendar"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../components/ui/popover"
import { CalendarDays, ChevronDown } from "lucide-react"
import { parseISO } from "date-fns"
import {
  supabase,
  Program,
  Participant,
  AttendanceRecord,
} from "../../lib/supabase"
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from "recharts"
import { TOWNSHIP_NAMES } from "../utils/constants"
import {
  displayReportDate,
  fetchReportPages,
  isReportDate,
  localReportDate,
  presetStartDate,
  type TimePeriod,
} from "../utils/report-data"
import logo from "../../../assets/logo.png"
import * as XLSX from "xlsx"

const PROGRAM_CATEGORIES = [
  "Healthy Living",
  "Interest & Social",
  "Low Income Support",
  "Young People",
  "Sustainability",
] as const

const getProgramCategory = (
  program: Pick<Program, "name" | "category">,
): string => {
  const storedCategory = program.category?.trim().toLowerCase()
  const reportCategory = PROGRAM_CATEGORIES.find(
    (category) => category.toLowerCase() === storedCategory,
  )
  if (reportCategory) return reportCategory

  // Legacy program types describe registration requirements, not report categories.
  const name = program.name.toLowerCase()
  if (
    /\b(?:food relief|food pantry|emergency relief|low income|financial counselling)\b/.test(
      name,
    )
  ) {
    return "Low Income Support"
  }
  if (
    name.includes("fitness") ||
    name.includes("strength") ||
    name.includes("chi kung") ||
    name.includes("walking") ||
    name.includes("men's moves")
  ) {
    return "Healthy Living"
  }
  if (
    /\barts?\b/.test(name) ||
    name.includes("lunch") ||
    name.includes("digital") ||
    name.includes("mentoring")
  ) {
    return "Interest & Social"
  }
  if (
    name.includes("homework") ||
    name.includes("playgroup") ||
    name.includes("dungeons")
  ) {
    return "Young People"
  }
  if (name.includes("garden")) {
    return "Sustainability"
  }
  if (storedCategory === "fitness") return "Healthy Living"
  if (storedCategory === "children") return "Young People"
  return "Interest & Social"
}

const AGE_GROUPS = [
  "under 18",
  "18-24",
  "25-44",
  "45-64",
  "65+",
  "Unknown",
] as const

const GENDERS = [
  "Female",
  "Male",
  "Non-binary",
  "Prefer not to say",
  "Other",
] as const

const ATSI_STATUS = ["Yes", "No", "Not specified"] as const
const CALD_BACKGROUND = ["Yes", "No"] as const

interface AutoFitNumberProps {
  children: ReactNode
}

// Shrinks large report figures only when their card no longer has enough room.
function AutoFitNumber({ children }: AutoFitNumberProps) {
  const numberRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = numberRef.current
    if (!element) return

    const fitNumber = () => {
      let fontSize = 36
      element.style.fontSize = `${fontSize}px`

      while (
        fontSize > 16 &&
        (element.scrollWidth > element.clientWidth + 1 ||
          element.scrollHeight > element.clientHeight + 1)
      ) {
        fontSize -= 1
        element.style.fontSize = `${fontSize}px`
      }
    }

    const observer = new ResizeObserver(fitNumber)
    observer.observe(element)
    fitNumber()

    return () => observer.disconnect()
  }, [children])

  return (
    <div
      ref={numberRef}
      className="h-11 min-w-0 overflow-hidden whitespace-nowrap font-bold leading-tight"
    >
      {children}
    </div>
  )
}

const COUNCILS = ["Adelaide Hills", "Mount Barker", "Other Councils"] as const

// Maps a raw council_region string to one of the three report buckets.
const getCouncilBucket = (councilRegion: string | null | undefined): string => {
  const region = councilRegion?.toLowerCase() ?? ""
  if (region.includes("adelaide hills")) return "Adelaide Hills"
  if (region.includes("mount barker")) return "Mount Barker"
  return "Other Councils"
}

interface FilterValues {
  startDate: string
  endDate: string
  programCategory: string
  program: string
  ageGroup: string
  gender: string
  atsiStatus: string
  caldBackground: string
  council: string
  township: string
}

type ReportsProgram = Pick<Program, "name" | "category"> & { id: string }
type ReportsParticipant = Participant & {
  id: string
  referral_sources?: unknown
}
type ReportEnrollment = {
  participant_id: string
  is_active: boolean | null
  withdrawal_reason: string | null
}

const getTownship = (participant: Participant) => {
  const township = participant.township?.trim()
  return township === "Other"
    ? participant.township_other?.trim() || township
    : township
}

const isCaldParticipant = (participant: Participant) =>
  Boolean(
    participant.country_of_birth?.trim() &&
      participant.country_of_birth.trim().toLowerCase() !== "australia",
  ) || participant.speak_other_language === "Yes"

const getAtsiStatus = (participant: Participant) => {
  const status = participant.identify_aboriginal_tsi?.trim().toLowerCase() ?? ""
  if (/^yes\b/.test(status)) return "Yes"
  if (status === "no") return "No"
  return "Not specified"
}

function getAgeGroup(dateOfBirth: string, asOf: string) {
  const birth = dateOfBirth?.slice(0, 10)
  if (!isReportDate(birth) || birth > asOf) return "Unknown"
  const age =
    Number(asOf.slice(0, 4)) -
    Number(birth.slice(0, 4)) -
    (asOf.slice(5) < birth.slice(5) ? 1 : 0)
  if (age < 18) return "under 18"
  if (age < 25) return "18-24"
  if (age < 45) return "25-44"
  if (age < 65) return "45-64"
  return "65+"
}

interface ParticipantReportRow {
  id: string
  name: string
  email: string
  culture: string
  language: string
  atsiInformation: string
  communicationPreferences: string
  status: "Active" | "Inactive"
}

interface ChartDatum {
  name: string
  value: number
}

interface ReportData {
  uniqueParticipants: number
  totalAttendances: number
  totalRecords: number
  attendanceRate: number
  atsiCount: number
  caldCount: number
  latestMatchingDate: string
  ageDistribution: ChartDatum[]
  genderDistribution: ChartDatum[]
  councilDistribution: ChartDatum[]
  townshipDistribution: ChartDatum[]
  referralDistribution: ChartDatum[]
  disabilityDistribution: ChartDatum[]
  programData: {
    id: string
    program: string
    category: string
    uniqueParticipants: number
    attendances: number
    attendanceRate: number
    sessionsHeld: number
  }[]
  participantRows: ParticipantReportRow[]
}

// Reports page — admin-only analytics dashboard for The Hut Community Centre.
//
// Data pipeline:
//   The page loads programs, participants, attendance and enrollments from
//   Supabase in pages. All subsequent filtering is done client-side via
//   the `reportData` useMemo so there is no re-fetching on filter changes.
//
// Filters: date range, program category, specific program, age group, gender,
//   ATSI status, CALD background, council, and township.
//
// Export options:
//   PDF — triggers window.print() so the browser prints the preview section.
//   Excel (.xlsx) — uses the `xlsx` library to write a multi-sheet workbook.
export default function Reports() {
  const [timePeriod, setTimePeriod] = useState<TimePeriod>("monthly")
  const [showPreview, setShowPreview] = useState(false)
  const [showExportMenu, setShowExportMenu] = useState(false)

  const [filterInputs, setFilters] = useState<FilterValues>(() => ({
    startDate: "",
    endDate: localReportDate(new Date()),
    programCategory: "all",
    program: "all",
    ageGroup: "all",
    gender: "all",
    atsiStatus: "all",
    caldBackground: "all",
    council: "all",
    township: "all",
  }))
  const filters = useMemo(
    () => ({
      ...filterInputs,
      startDate:
        timePeriod === "custom"
          ? filterInputs.startDate
          : presetStartDate(timePeriod, filterInputs.endDate),
    }),
    [filterInputs, timePeriod],
  )
  const validDateRange =
    isReportDate(filters.startDate) &&
    isReportDate(filters.endDate) &&
    filters.startDate <= filters.endDate

  const [programs, setPrograms] = useState<ReportsProgram[]>([])
  const [participants, setParticipants] = useState<ReportsParticipant[]>([])
  const [attendanceRecords, setAttendanceRecords] =
    useState<AttendanceRecord[]>([])
  const [activeParticipantIds, setActiveParticipantIds] = useState(
    new Set<string>(),
  )
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const canReport = validDateRange && !loading && !loadError

  const exportMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setLoadError(false)
    void Promise.all([
      fetchReportPages<ReportsProgram>((from, to) =>
        supabase
          .from("programs")
          .select("id, name, category")
          .order("name")
          .order("id")
          .range(from, to)
          .abortSignal(controller.signal),
      ),
      fetchReportPages<ReportsParticipant>((from, to) =>
        supabase
          .from("participants")
          .select("*")
          .order("id")
          .range(from, to)
          .abortSignal(controller.signal),
      ),
      fetchReportPages<AttendanceRecord>((from, to) =>
        supabase
          .from("attendance_records")
          .select("program_id, participant_id, date, status")
          .order("id")
          .range(from, to)
          .abortSignal(controller.signal),
      ),
      fetchReportPages<ReportEnrollment>((from, to) =>
        supabase
          .from("program_enrollments")
          .select("participant_id, is_active, withdrawal_reason")
          .order("id")
          .range(from, to)
          .abortSignal(controller.signal),
      ),
    ])
      .then(([loadedPrograms, loadedParticipants, records, enrollments]) => {
        if (controller.signal.aborted) return
        setPrograms(loadedPrograms)
        setParticipants(loadedParticipants)
        setAttendanceRecords(records)
        // Preserve the original profile status rule, rather than interpreting
        // withdrawal from a single program as deactivation of the entire profile.
        setActiveParticipantIds(
          new Set(
            enrollments
              .filter(
                (enrollment) =>
                  enrollment.is_active !== false ||
                  enrollment.withdrawal_reason !== "Profile deactivated",
              )
              .map((enrollment) => enrollment.participant_id),
          ),
        )
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        console.error("Error loading report data:", error)
        setLoadError(true)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [loadAttempt])

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(event.target as Node)
      ) {
        setShowExportMenu(false)
      }
    }
    if (showExportMenu) {
      document.addEventListener("mousedown", handleClickOutside)
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside)
    }
  }, [showExportMenu])

  const ageAsOf = localReportDate(new Date())
  const availableValues = useMemo(
    () => ({
      programCategories: new Set(programs.map(getProgramCategory)),
      ageGroups: new Set(
        participants.map((p) => getAgeGroup(p.date_of_birth, ageAsOf)),
      ),
      genders: new Set(participants.map((p) => p.gender)),
      atsiStatuses: new Set(participants.map(getAtsiStatus)),
      caldBackgrounds: new Set(
        participants.map((p) => (isCaldParticipant(p) ? "Yes" : "No")),
      ),
      councils: new Set(
        participants.map((p) => getCouncilBucket(p.council_region)),
      ),
      townships: new Set(participants.flatMap((p) => getTownship(p) || [])),
    }),
    [programs, participants, ageAsOf],
  )
  const programOptions = programs.filter(
    (program) =>
      filters.programCategory === "all" ||
      getProgramCategory(program) === filters.programCategory,
  )
  const selectedProgram = programs.find(
    (program) => program.id === filters.program,
  )

  // All report calculations run inside useMemo so they only recompute when
  // the underlying data or filters change. Avoids redundant work on every render.
  const reportData = useMemo<ReportData>(() => {
    const filteredParticipants = participants.filter((p) => {
      const ageGroup = getAgeGroup(p.date_of_birth, ageAsOf)
      const isCald = isCaldParticipant(p)
      const council = getCouncilBucket(p.council_region)

      if (filters.ageGroup !== "all" && ageGroup !== filters.ageGroup)
        return false
      if (filters.gender !== "all" && p.gender !== filters.gender) return false
      if (
        filters.atsiStatus !== "all" &&
        getAtsiStatus(p) !== filters.atsiStatus
      )
        return false
      if (
        filters.caldBackground !== "all" &&
        (isCald ? "Yes" : "No") !== filters.caldBackground
      )
        return false
      if (filters.council !== "all" && council !== filters.council) return false
      if (filters.township !== "all" && getTownship(p) !== filters.township)
        return false

      return true
    })

    const participantIds = new Set(filteredParticipants.map((p) => p.id))

    const programById = new Map(
      programs
        .filter(
          (program) =>
            (filters.programCategory === "all" ||
              getProgramCategory(program) === filters.programCategory) &&
            (filters.program === "all" || program.id === filters.program),
        )
        .map((program) => [program.id, program]),
    )
    let latestMatchingDate = ""
    const filteredRecords = attendanceRecords.filter((record) => {
      if (
        !participantIds.has(record.participant_id) ||
        !programById.has(record.program_id)
      )
        return false
      // Attendance uses a PostgreSQL DATE, so compare the ISO calendar dates
      // directly and include both selected endpoints without UTC conversion.
      if (record.date > latestMatchingDate) latestMatchingDate = record.date
      return (
        validDateRange &&
        record.date >= filters.startDate &&
        record.date <= filters.endDate
      )
    })

    // Keep the legacy cohort: people with a present OR absent record in scope.
    // Only present records contribute to total attendances.
    const uniqueParticipantIds = new Set(
      filteredRecords.map((r) => r.participant_id),
    )
    const participantsForCharts = filteredParticipants.filter((p) =>
      uniqueParticipantIds.has(p.id),
    )
    const presentRecords = filteredRecords.filter((r) => r.status === "present")

    const uniqueParticipants = uniqueParticipantIds.size
    const totalAttendances = presentRecords.length
    const totalRecords = filteredRecords.length
    const attendanceRate =
      totalRecords > 0 ? (totalAttendances / totalRecords) * 100 : 0

    // ATSI count - use participantsForCharts (filtered by program)
    const atsiCount = participantsForCharts.filter(
      (p) => getAtsiStatus(p) === "Yes",
    ).length

    // CALD count - use participantsForCharts (filtered by program)
    const caldCount = participantsForCharts.filter(isCaldParticipant).length

    // Age distribution - use participantsForCharts (filtered by program)
    const ageDistMap = new Map<string, number>()
    participantsForCharts.forEach((p) => {
      const group = getAgeGroup(p.date_of_birth, ageAsOf)
      ageDistMap.set(group, (ageDistMap.get(group) || 0) + 1)
    })
    const ageDistribution = Array.from(ageDistMap.entries()).map(
      ([name, value]) => ({ name, value }),
    )

    // Gender distribution - use participantsForCharts (filtered by program)
    const genderDistMap = new Map<string, number>()
    participantsForCharts.forEach((p) => {
      const gender = p.gender?.trim() || "Not specified"
      genderDistMap.set(gender, (genderDistMap.get(gender) || 0) + 1)
    })
    const genderDistribution = Array.from(genderDistMap.entries()).map(
      ([name, value]) => ({ name, value }),
    )

    // Council distribution - use participantsForCharts (filtered by program)
    const councilDistMap = new Map<string, number>()
    participantsForCharts.forEach((p) => {
      const council =
        (p.council_region || "Unknown")
          .replace(/\b(?:district\s+)?councils?\b/gi, "")
          .replace(/\s{2,}/g, " ")
          .trim() || "Unknown"
      councilDistMap.set(council, (councilDistMap.get(council) || 0) + 1)
    })
    const councilDistribution = Array.from(councilDistMap.entries()).map(
      ([name, value]) => ({ name, value }),
    )

    // Township distribution - use participantsForCharts (filtered by program)
    const townshipDistMap = new Map<string, number>()
    participantsForCharts.forEach((p) => {
      const township = getTownship(p) || "Unknown"
      townshipDistMap.set(township, (townshipDistMap.get(township) || 0) + 1)
    })
    const townshipDistribution = Array.from(townshipDistMap.entries()).map(
      ([name, value]) => ({ name, value }),
    )

    // Referral / "How did you hear about us" distribution - use participantsForCharts (filtered by program)
    const referralDistMap = new Map<string, number>()
    participantsForCharts.forEach((p) => {
      let sources: string[] = []
      if (p.referral_sources) {
        try {
          const parsed =
            typeof p.referral_sources === "string"
              ? JSON.parse(p.referral_sources)
              : p.referral_sources
          if (Array.isArray(parsed)) {
            sources = parsed
              .filter((value): value is string => typeof value === "string")
              .map((value) => value.trim())
              .filter(Boolean)
          }
        } catch {
          // ignore parse errors
        }
      }
      if (sources.length === 0) {
        referralDistMap.set(
          "Not specified",
          (referralDistMap.get("Not specified") || 0) + 1,
        )
      } else {
        const labels = new Set(
          sources.map((src) => {
            // Trim "Other: ..." to just "Other"
            const shortenedLabels: Record<string, string> = {
              "Email from The Hut": "Email",
              "Social Media (Facebook)": "Social Media",
              "Local Newspaper": "Newspaper",
              "Local Noticeboard": "Noticeboard",
            }
            return src.startsWith("Other:")
              ? "Other"
              : shortenedLabels[src] || src
          }),
        )
        labels.forEach((label) => {
          referralDistMap.set(label, (referralDistMap.get(label) || 0) + 1)
        })
      }
    })
    const referralDistribution = Array.from(referralDistMap.entries()).map(
      ([name, value]) => ({ name, value }),
    )

    // Disability / additional requirements distribution - use participantsForCharts (filtered by program)
    const disabilityDistMap = new Map<string, number>()
    participantsForCharts.forEach((p) => {
      const hasReqs =
        p.additional_requirements && p.additional_requirements.trim() !== ""
      const label = hasReqs ? "Has Additional Requirements" : "None"
      disabilityDistMap.set(label, (disabilityDistMap.get(label) || 0) + 1)
    })
    const disabilityDistribution = Array.from(disabilityDistMap.entries()).map(
      ([name, value]) => ({ name, value }),
    )

    // Program data
    const programDataMap = new Map<string, {
      program: string
      category: string
      participantIds: Set<string>
      attendances: number
      totalRecords: number
      sessionDates: Set<string>
    }>()

    filteredRecords.forEach((record) => {
      const prog = programById.get(record.program_id)
      if (!prog) return
      const existing = programDataMap.get(prog.id) || {
        program: prog.name,
        category: getProgramCategory(prog),
        participantIds: new Set(),
        attendances: 0,
        totalRecords: 0,
        sessionDates: new Set(),
      }
      existing.participantIds.add(record.participant_id)
      if (record.status === "present") existing.attendances++
      existing.totalRecords++
      existing.sessionDates.add(record.date)
      programDataMap.set(prog.id, existing)
    })

    const programData = Array.from(programDataMap.entries())
      .map(([id, data]) => ({
        id,
        program: data.program,
        category: data.category,
        uniqueParticipants: data.participantIds.size,
        attendances: data.attendances,
        attendanceRate:
          data.totalRecords > 0
            ? (data.attendances / data.totalRecords) * 100
            : 0,
        sessionsHeld: data.sessionDates.size,
      }))
      .sort((a, b) => a.program.localeCompare(b.program))

    // Participant details table, including active / inactive status.
    const participantRows: ParticipantReportRow[] = participantsForCharts
      .map((p) => {
        const communicationPreferences = [
          p.receive_newsletter ? "Newsletters" : null,
          p.receive_course_notifications
            ? "Course/program notifications"
            : null,
        ].filter(Boolean) as string[]

        let culture = "Not provided"
        if (p.cultural_identity === "No") {
          culture = "No cultural group"
        } else if (p.cultural_identity_details) {
          culture = p.cultural_identity_details
        } else if (p.cultural_identity === "Yes") {
          culture = "Cultural group identified"
        }

        let language = "Not provided"
        if (p.speak_other_language === "No") {
          language = "English"
        } else if (p.other_language_details) {
          language = p.other_language_details
        } else if (p.speak_other_language === "Yes") {
          language = "Language other than English"
        }

        return {
          id: p.id,
          name:
            `${p.first_name || ""} ${p.last_name || ""}`.trim() ||
            "Unnamed participant",
          email: p.email || "Not provided",
          culture,
          language,
          atsiInformation: p.identify_aboriginal_tsi || "Not provided",
          communicationPreferences:
            communicationPreferences.length > 0
              ? communicationPreferences.join(", ")
              : "None selected",
          status: activeParticipantIds.has(p.id)
            ? "Active" as const
            : "Inactive" as const,
        }
      })
      .sort((a, b) => {
        if (a.status !== b.status) {
          return a.status === "Active" ? -1 : 1
        }
        return a.name.localeCompare(b.name)
      })

    return {
      uniqueParticipants,
      totalAttendances,
      totalRecords,
      attendanceRate,
      atsiCount,
      caldCount,
      latestMatchingDate,
      ageDistribution,
      genderDistribution,
      councilDistribution,
      townshipDistribution,
      referralDistribution,
      disabilityDistribution,
      programData,
      participantRows,
    }
  }, [
    participants,
    programs,
    attendanceRecords,
    filters,
    activeParticipantIds,
    ageAsOf,
    validDateRange,
  ])

  const handleFilterChange = (key: keyof FilterValues, value: string) => {
    setShowExportMenu(false)
    setFilters((prev) => {
      const next = { ...prev, [key]: value }
      if (
        key === "programCategory" &&
        value !== "all" &&
        selectedProgram &&
        getProgramCategory(selectedProgram) !== value
      ) {
        next.program = "all"
      }
      return next
    })
  }

  const handlePeriodChange = (period: TimePeriod) => {
    setShowExportMenu(false)
    if (period === "custom" && timePeriod !== "custom") {
      setFilters((prev) => ({ ...prev, startDate: filters.startDate }))
    } else if (period !== "custom" && !isReportDate(filters.endDate)) {
      setFilters((prev) => ({ ...prev, endDate: localReportDate(new Date()) }))
    }
    setTimePeriod(period)
  }

  const handleDateChange = (key: "startDate" | "endDate", value: string) => {
    setShowExportMenu(false)
    setFilters((prev) => ({
      ...prev,
      // Keep the displayed start date when the end date of a preset is edited.
      startDate: filters.startDate,
      [key]: value,
    }))
    setTimePeriod("custom")
  }

  const demographicFilters = [
    ["Age group", filters.ageGroup],
    ["Gender", filters.gender],
    ["ATSI status", filters.atsiStatus],
    ["CALD background", filters.caldBackground],
    ["Council", filters.council],
    ["Township", filters.township],
  ]
  const periodLabel =
    timePeriod === "custom"
      ? "Custom Range"
      : timePeriod.charAt(0).toUpperCase() + timePeriod.slice(1)

  const handleExport = (format: "pdf" | "xlsx") => {
    if (!canReport) return
    setShowExportMenu(false)
    if (format === "pdf") {
      // Direct export must mount the report and let the charts measure before printing.
      flushSync(() => setShowPreview(true))
      requestAnimationFrame(() => requestAnimationFrame(() => window.print()))
    } else {
      // Export the same rows, metrics, and chart counts as the preview.
      const wb = XLSX.utils.book_new()

      // Sheet 1: Program Details
      const programSheetData = [
        [
          "Program",
          "Category",
          "Sessions Held",
          "Unique Participants",
          "Attendances",
          "Attendance Rate",
        ],
        ...reportData.programData.map((p) => [
          p.program,
          p.category,
          p.sessionsHeld,
          p.uniqueParticipants,
          p.attendances,
          `${p.attendanceRate.toFixed(1)}%`,
        ]),
      ]
      const ws1 = XLSX.utils.aoa_to_sheet(programSheetData)
      XLSX.utils.book_append_sheet(wb, ws1, "Program Details")

      // Sheet 2: Participants
      const participantSheetData = [
        [
          "Name",
          "Email",
          "Culture",
          "Language",
          "ATSI Information",
          "Communication Preferences",
          "Status",
        ],
        ...reportData.participantRows.map((p) => [
          p.name,
          p.email,
          p.culture,
          p.language,
          p.atsiInformation,
          p.communicationPreferences,
          p.status,
        ]),
      ]
      const ws2 = XLSX.utils.aoa_to_sheet(participantSheetData)
      XLSX.utils.book_append_sheet(wb, ws2, "Participants")

      // Sheet 3: Summary Stats
      const summarySheetData = [
        ["Report filter", "Selection"],
        ["Period", periodLabel],
        ["Start date", filters.startDate],
        ["End date", filters.endDate],
        [
          "Program category",
          filters.programCategory === "all" ? "All" : filters.programCategory,
        ],
        ["Program", selectedProgram?.name ?? "All"],
        ...demographicFilters.map(([label, value]) => [
          label,
          value === "all" ? "All" : value,
        ]),
        [],
        ["Metric", "Value"],
        ["Unique Participants", reportData.uniqueParticipants],
        ["Total Attendances", reportData.totalAttendances],
        ["Total Records", reportData.totalRecords],
        ["Attendance Rate", `${reportData.attendanceRate.toFixed(1)}%`],
        ["Identifying as ATSI", reportData.atsiCount],
        ["Identifying as CALD", reportData.caldCount],
        [],
        ["Age Group", "Count"],
        ...reportData.ageDistribution.map((d) => [d.name, d.value]),
        [],
        ["Gender", "Count"],
        ...reportData.genderDistribution.map((d) => [d.name, d.value]),
        [],
        ["Council Area", "Count"],
        ...reportData.councilDistribution.map((d) => [d.name, d.value]),
        [],
        ["Township", "Count"],
        ...reportData.townshipDistribution.map((d) => [d.name, d.value]),
        [],
        ["How Did You Hear About Us", "Count"],
        ...reportData.referralDistribution.map((d) => [d.name, d.value]),
        [],
        ["Disability / Additional Requirements", "Count"],
        ...reportData.disabilityDistribution.map((d) => [d.name, d.value]),
      ]
      const ws3 = XLSX.utils.aoa_to_sheet(summarySheetData)
      XLSX.utils.book_append_sheet(wb, ws3, "Summary")

      XLSX.writeFile(
        wb,
        `report-${filters.startDate}-to-${filters.endDate}.xlsx`,
      )
    }
  }

  const getReportSubtitle = () => {
    const category =
      filters.programCategory === "all"
        ? "All program categories"
        : filters.programCategory
    const program = selectedProgram?.name ?? "All programs"
    return `${periodLabel} Report – ${category} – ${program}`
  }

  const COLORS = [
    "#14B8A6",
    "#3B82F6",
    "#8B5CF6",
    "#F59E0B",
    "#10B981",
    "#EC4899",
    "#F97316",
    "#06B6D4",
    "#84CC16",
    "#A855F7",
  ]

  const renderCenteredPieChart = (data: ChartDatum[]) => {
    const total = data.reduce((sum, row) => sum + row.value, 0)
    return (
      <div className="min-w-0">
        <div className="h-[210px] w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data}
                outerRadius="88%"
                dataKey="value"
                isAnimationActive={false}
              >
                {data.map((entry, index) => (
                  <Cell key={entry.name} fill={COLORS[index % COLORS.length]} />
                ))}
              </Pie>
              <Tooltip />
            </PieChart>
          </ResponsiveContainer>
        </div>
        <ul className="flex flex-wrap justify-center gap-x-4 gap-y-2 px-2 pb-3 text-sm text-gray-700">
          {data.map(({ name, value }, index) => (
            <li key={name} className="flex min-w-0 items-start gap-2">
              <span
                aria-hidden="true"
                className="mt-1.5 size-3 shrink-0 rounded-full"
                style={{ backgroundColor: COLORS[index % COLORS.length] }}
              />
              <span className="break-words">
                {name}: {value} ({((value / total) * 100).toFixed(0)}%)
              </span>
            </li>
          ))}
        </ul>
      </div>
    )
  }

  return (
    <Layout title="View Reports">
      <div className="mx-auto min-w-0 max-w-[1800px]">
        {/* Report Filters Section */}
        <div className="mb-8 rounded-[28px] border border-[#d9d9d9] bg-white px-4 py-8 sm:px-10 print:hidden">
          <h2 className="mb-7 text-[22px] font-bold leading-none tracking-tight text-[#152238]">
            Report Filters
          </h2>

          {/* Time Period Controls */}
          <div className="mb-8">
            <div className="flex flex-wrap gap-4">
              {([
                "weekly",
                "monthly",
                "quarterly",
                "annually",
                "custom",
              ] as TimePeriod[]).map((period) => (
                <button
                  key={period}
                  onClick={() => handlePeriodChange(period)}
                  aria-pressed={timePeriod === period}
                  className={`min-h-11 rounded-full border px-7 py-2.5 text-[1rem] font-bold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                    timePeriod === period
                      ? "border-teal-500 bg-teal-500/10 text-teal-700"
                      : "border-[#d9d9d9] bg-white text-[#152238] hover:bg-slate-50"
                  }`}
                >
                  {period === "custom"
                    ? "Custom Range"
                    : period.charAt(0).toUpperCase() + period.slice(1)}
                </button>
              ))}
            </div>
          </div>

          {/* Filter Fields */}
          <div className="space-y-6">
            {/* Line 1 */}
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
              <ReportDatePicker
                id="report-start"
                label="Start date"
                value={filters.startDate}
                invalid={!validDateRange}
                onChange={(value) => handleDateChange("startDate", value)}
              />
              <ReportDatePicker
                id="report-end"
                label="End date"
                value={filters.endDate}
                invalid={!validDateRange}
                onChange={(value) => handleDateChange("endDate", value)}
              />
              <div>
                <label
                  htmlFor="report-category"
                  className="mb-3 block text-[1.1rem] font-bold text-[#152238]"
                >
                  Program category
                </label>
                <select
                  id="report-category"
                  value={filters.programCategory}
                  onChange={(e) =>
                    handleFilterChange("programCategory", e.target.value)
                  }
                  className="h-[66px] w-full rounded-[20px] border border-[#d9d9d9] bg-white px-5 text-[0.98rem] text-[#152238] outline-none transition-all focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10"
                >
                  <option value="all">All program categories</option>
                  {PROGRAM_CATEGORIES.map((cat) => (
                    <option
                      key={cat}
                      value={cat}
                      className={
                        availableValues.programCategories.has(cat)
                          ? "text-black"
                          : "text-gray-400"
                      }
                      disabled={!availableValues.programCategories.has(cat)}
                    >
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="report-program"
                  className="mb-3 block text-[1.1rem] font-bold text-[#152238]"
                >
                  Program
                </label>
                <select
                  id="report-program"
                  value={filters.program}
                  onChange={(e) =>
                    handleFilterChange("program", e.target.value)
                  }
                  className="h-[66px] w-full rounded-[20px] border border-[#d9d9d9] bg-white px-5 text-[0.98rem] text-[#152238] outline-none transition-all focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10"
                >
                  <option value="all">All programs</option>
                  {programOptions.map((prog) => (
                    <option key={prog.id} value={prog.id}>
                      {prog.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Line 2 */}
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="report-age"
                  className="mb-3 block text-[1.1rem] font-bold text-[#152238]"
                >
                  Age group
                </label>
                <select
                  id="report-age"
                  value={filters.ageGroup}
                  onChange={(e) =>
                    handleFilterChange("ageGroup", e.target.value)
                  }
                  className="h-[66px] w-full rounded-[20px] border border-[#d9d9d9] bg-white px-5 text-[0.98rem] text-[#152238] outline-none transition-all focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10"
                >
                  <option value="all">All age groups</option>
                  {AGE_GROUPS.map((age) => (
                    <option
                      key={age}
                      value={age}
                      className={
                        availableValues.ageGroups.has(age)
                          ? "text-black"
                          : "text-gray-400"
                      }
                      disabled={!availableValues.ageGroups.has(age)}
                    >
                      {age}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="report-gender"
                  className="mb-3 block text-[1.1rem] font-bold text-[#152238]"
                >
                  Gender
                </label>
                <select
                  id="report-gender"
                  value={filters.gender}
                  onChange={(e) => handleFilterChange("gender", e.target.value)}
                  className="h-[66px] w-full rounded-[20px] border border-[#d9d9d9] bg-white px-5 text-[0.98rem] text-[#152238] outline-none transition-all focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10"
                >
                  <option value="all">All genders</option>
                  {[...new Set([...GENDERS, ...availableValues.genders])]
                    .filter(Boolean)
                    .map((gen) => (
                      <option
                        key={gen}
                        value={gen}
                        className={
                          availableValues.genders.has(gen)
                            ? "text-black"
                            : "text-gray-400"
                        }
                        disabled={!availableValues.genders.has(gen)}
                      >
                        {gen}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="report-atsi"
                  className="mb-3 block text-[1.1rem] font-bold text-[#152238]"
                >
                  ATSI status
                </label>
                <select
                  id="report-atsi"
                  value={filters.atsiStatus}
                  onChange={(e) =>
                    handleFilterChange("atsiStatus", e.target.value)
                  }
                  className="h-[66px] w-full rounded-[20px] border border-[#d9d9d9] bg-white px-5 text-[0.98rem] text-[#152238] outline-none transition-all focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10"
                >
                  <option value="all">All ATSI statuses</option>
                  {ATSI_STATUS.map((status) => (
                    <option
                      key={status}
                      value={status}
                      className={
                        availableValues.atsiStatuses.has(status)
                          ? "text-black"
                          : "text-gray-400"
                      }
                      disabled={!availableValues.atsiStatuses.has(status)}
                    >
                      {status}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="report-cald"
                  className="mb-3 block text-[1.1rem] font-bold text-[#152238]"
                >
                  CALD background
                </label>
                <select
                  id="report-cald"
                  value={filters.caldBackground}
                  onChange={(e) =>
                    handleFilterChange("caldBackground", e.target.value)
                  }
                  className="h-[66px] w-full rounded-[20px] border border-[#d9d9d9] bg-white px-5 text-[0.98rem] text-[#152238] outline-none transition-all focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10"
                >
                  <option value="all">All CALD backgrounds</option>
                  {CALD_BACKGROUND.map((bg) => (
                    <option
                      key={bg}
                      value={bg}
                      className={
                        availableValues.caldBackgrounds.has(bg)
                          ? "text-black"
                          : "text-gray-400"
                      }
                      disabled={!availableValues.caldBackgrounds.has(bg)}
                    >
                      {bg}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Line 3 */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div>
                <label
                  htmlFor="report-council"
                  className="mb-3 block text-[1.1rem] font-bold text-[#152238]"
                >
                  Council
                </label>
                <select
                  id="report-council"
                  value={filters.council}
                  onChange={(e) =>
                    handleFilterChange("council", e.target.value)
                  }
                  className="h-[66px] w-full rounded-[20px] border border-[#d9d9d9] bg-white px-5 text-[0.98rem] text-[#152238] outline-none transition-all focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10"
                >
                  <option value="all">All Councils</option>
                  {COUNCILS.map((council) => (
                    <option
                      key={council}
                      value={council}
                      className={
                        availableValues.councils.has(council)
                          ? "text-black"
                          : "text-gray-400"
                      }
                      disabled={!availableValues.councils.has(council)}
                    >
                      {council}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="report-township"
                  className="mb-3 block text-[1.1rem] font-bold text-[#152238]"
                >
                  Township
                </label>
                <select
                  id="report-township"
                  value={filters.township}
                  onChange={(e) =>
                    handleFilterChange("township", e.target.value)
                  }
                  className="h-[66px] w-full rounded-[20px] border border-[#d9d9d9] bg-white px-5 text-[0.98rem] text-[#152238] outline-none transition-all focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10"
                >
                  <option value="all">All townships</option>
                  {[
                    ...new Set([
                      ...TOWNSHIP_NAMES,
                      ...availableValues.townships,
                    ]),
                  ]
                    .sort((a, b) => a.localeCompare(b))
                    .map((town) => (
                      <option
                        key={town}
                        value={town}
                        className={
                          availableValues.townships.has(town)
                            ? "text-black"
                            : "text-gray-400"
                        }
                        disabled={!availableValues.townships.has(town)}
                      >
                        {town}
                      </option>
                    ))}
                </select>
              </div>
            </div>
          </div>

          {!validDateRange && (
            <p
              id="report-date-error"
              role="alert"
              className="mt-4 text-sm font-medium text-red-800"
            >
              Choose valid start and end dates. The start date must be on or
              before the end date.
            </p>
          )}
          {loading && (
            <p role="status" className="mt-4 text-sm text-gray-700">
              Loading report data…
            </p>
          )}
          {loadError && (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <p role="alert" className="text-sm font-medium text-red-800">
                Report data couldn’t be loaded.
              </p>
              <button
                type="button"
                onClick={() => setLoadAttempt((attempt) => attempt + 1)}
                className="min-h-11 rounded-lg border border-gray-300 px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-teal-700"
              >
                Retry
              </button>
            </div>
          )}

          {/* Action Buttons */}
          <div className="mt-10 flex flex-wrap items-center gap-4">
            <button
              onClick={() => setShowPreview(true)}
              disabled={!canReport}
              className="h-[60px] rounded-[18px] border border-[#d9d9d9] bg-white px-8 text-[1rem] font-bold text-[#152238] transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              Preview Report
            </button>

            <div
              ref={exportMenuRef}
              className={`relative inline-flex rounded-[18px] bg-gradient-to-br from-teal-500 to-teal-600 ${canReport ? "" : "opacity-60"}`}
            >
              <button
                onClick={() => setShowExportMenu(!showExportMenu)}
                disabled={!canReport}
                aria-expanded={showExportMenu && canReport}
                className="h-[60px] rounded-l-[18px] px-8 text-[1rem] font-bold text-white transition-colors enabled:hover:bg-teal-800/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:cursor-not-allowed"
              >
                Export Report
              </button>
              <button
                onClick={() => setShowExportMenu(!showExportMenu)}
                disabled={!canReport}
                aria-expanded={showExportMenu && canReport}
                className="flex h-[60px] w-[64px] items-center justify-center rounded-r-[18px] border-l border-white/30 text-white transition-colors enabled:hover:bg-teal-800/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:cursor-not-allowed"
                aria-label="Choose export format"
              >
                <ChevronDown size={18} />
              </button>

              {showExportMenu && canReport && (
                <div className="absolute left-0 top-full z-10 mt-2 min-w-[190px] overflow-hidden rounded-2xl border border-[#d9d9d9] bg-white shadow-[0_18px_40px_rgba(15,23,42,0.12)]">
                  <button
                    onClick={() => handleExport("pdf")}
                    className="block min-h-11 w-full whitespace-nowrap px-4 py-3 text-left text-[0.95rem] text-[#152238] hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-teal-700"
                  >
                    Export as PDF
                  </button>
                  <button
                    onClick={() => handleExport("xlsx")}
                    className="block min-h-11 w-full whitespace-nowrap px-4 py-3 text-left text-[0.95rem] text-[#152238] hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-teal-700"
                  >
                    Export as Excel (.xlsx)
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Report Preview */}
        {showPreview && canReport && (
          <div className="mb-8 min-w-0 rounded-2xl bg-white p-4 shadow-lg sm:p-8 print:p-4 print:shadow-none">
            {/* Report Header */}
            <div className="mb-6 border-b-2 border-gray-200 pb-4 print:mb-4 print:pb-3">
              <div className="grid grid-cols-[minmax(0,1fr)_fit-content(44%)] items-start gap-2 sm:grid-cols-[minmax(0,1fr)_fit-content(15rem)] sm:gap-4">
                <div className="flex min-w-0 items-start gap-2 sm:items-center sm:gap-4">
                  <img src={logo} alt="The Hut" className="h-7 w-auto max-w-8 shrink-0 object-contain sm:h-16 sm:max-w-none" />
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <h1 className="text-lg font-bold leading-tight text-gray-900 sm:text-3xl">
                      The Hut Community Centre
                    </h1>
                    <p className="mt-1 text-sm text-gray-600 sm:text-lg">
                      {getReportSubtitle()}
                    </p>
                    <p className="mt-1 text-sm text-gray-700">
                      {demographicFilters
                        .filter(([, value]) => value !== "all")
                        .map(([label, value]) => `${label}: ${value}`)
                        .join(" · ") || "All participant demographics"}
                    </p>
                  </div>
                </div>
                <div className="min-w-0 justify-self-end text-right text-sm text-gray-600 [overflow-wrap:anywhere]">
                  <div>From: {displayReportDate(filters.startDate)}</div>
                  <div>To: {displayReportDate(filters.endDate)}</div>
                  <div>
                    Generated: {new Date().toLocaleDateString()}{" "}
                    {new Date().toLocaleTimeString()}
                  </div>
                </div>
              </div>
            </div>

            {reportData.totalRecords === 0 && (
              <div
                role="status"
                className="mb-6 rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-800"
              >
                No attendance records match these filters and dates.
                {reportData.latestMatchingDate && timePeriod !== "custom" && (
                  <button
                    type="button"
                    className="ml-2 min-h-11 rounded-md px-2 font-semibold text-teal-800 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-teal-700 print:hidden"
                    onClick={() =>
                      handleFilterChange(
                        "endDate",
                        reportData.latestMatchingDate,
                      )
                    }
                  >
                    Use latest matching date (
                    {displayReportDate(reportData.latestMatchingDate)})
                  </button>
                )}
              </div>
            )}

            {/* Key Metrics — 6 cards */}
            <div className="mb-6 grid grid-cols-2 gap-6 md:grid-cols-3 lg:grid-cols-6 print:mb-4">
              <div className="min-w-0 rounded-xl bg-gradient-to-br from-teal-500 to-teal-600 p-5 text-white shadow-lg print:bg-teal-600 print:shadow-none">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide">
                  Unique Participants
                </div>
                <AutoFitNumber>{reportData.uniqueParticipants}</AutoFitNumber>
              </div>
              <div className="min-w-0 rounded-xl bg-gradient-to-br from-blue-500 to-blue-600 p-5 text-white shadow-lg print:bg-blue-600 print:shadow-none">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide">
                  Total Attendances
                </div>
                <AutoFitNumber>{reportData.totalAttendances}</AutoFitNumber>
              </div>
              <div className="min-w-0 rounded-xl bg-gradient-to-br from-purple-500 to-purple-600 p-5 text-white shadow-lg print:bg-purple-600 print:shadow-none">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide">
                  Total Records
                </div>
                <AutoFitNumber>{reportData.totalRecords}</AutoFitNumber>
              </div>
              <div className="min-w-0 rounded-xl bg-gradient-to-br from-green-500 to-green-600 p-5 text-white shadow-lg print:bg-green-600 print:shadow-none">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide">
                  Attendance Rate
                </div>
                <AutoFitNumber>
                  {reportData.attendanceRate.toFixed(1)}%
                </AutoFitNumber>
              </div>
              <div className="min-w-0 rounded-xl bg-gradient-to-br from-orange-500 to-orange-600 p-5 text-white shadow-lg print:bg-orange-600 print:shadow-none">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide">
                  Identifying as ATSI
                </div>
                <AutoFitNumber>{reportData.atsiCount}</AutoFitNumber>
              </div>
              <div className="min-w-0 rounded-xl bg-gradient-to-br from-pink-500 to-pink-600 p-5 text-white shadow-lg print:bg-pink-600 print:shadow-none">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide">
                  Identifying as CALD
                </div>
                <AutoFitNumber>{reportData.caldCount}</AutoFitNumber>
              </div>
            </div>

            {/* Charts Row 1: Age & Gender */}
            <div className="mb-6 grid grid-cols-1 gap-6 md:grid-cols-2 print:mb-4 print:gap-4">
              <div className="rounded-xl border border-gray-200 p-4 print:border-gray-300 print:p-3">
                <h3 className="mb-3 pl-2 text-left text-xl font-bold text-gray-900 print:mb-2 print:text-lg">
                  Age Distribution
                </h3>
                {reportData.ageDistribution.length > 0 ? (
                  renderCenteredPieChart(reportData.ageDistribution)
                ) : (
                  <div className="py-8 text-center text-gray-500">
                    No data available
                  </div>
                )}
              </div>
              <div className="rounded-xl border border-gray-200 p-4 print:border-gray-300 print:p-3">
                <h3 className="mb-3 pl-2 text-left text-xl font-bold text-gray-900 print:mb-2 print:text-lg">
                  Gender Distribution
                </h3>
                {reportData.genderDistribution.length > 0 ? (
                  renderCenteredPieChart(reportData.genderDistribution)
                ) : (
                  <div className="py-8 text-center text-gray-500">
                    No data available
                  </div>
                )}
              </div>
            </div>

            {/* Charts Row 2: Council & Township */}
            <div className="mb-6 grid grid-cols-1 gap-6 md:grid-cols-2 print:mb-4 print:gap-4">
              <div className="rounded-xl border border-gray-200 p-4 print:border-gray-300 print:p-3">
                <h3 className="mb-3 pl-2 text-left text-xl font-bold text-gray-900 print:mb-2 print:text-lg">
                  Council Areas
                </h3>
                {reportData.councilDistribution.length > 0 ? (
                  renderCenteredPieChart(reportData.councilDistribution)
                ) : (
                  <div className="py-8 text-center text-gray-500">
                    No data available
                  </div>
                )}
              </div>
              <div className="rounded-xl border border-gray-200 p-4 print:border-gray-300 print:p-3">
                <h3 className="mb-3 pl-2 text-left text-xl font-bold text-gray-900 print:mb-2 print:text-lg">
                  Townships
                </h3>
                {reportData.townshipDistribution.length > 0 ? (
                  renderCenteredPieChart(reportData.townshipDistribution)
                ) : (
                  <div className="py-8 text-center text-gray-500">
                    No data available
                  </div>
                )}
              </div>
            </div>

            {/* Charts Row 3: How Did You Hear & Disability */}
            <div className="mb-6 grid grid-cols-1 gap-6 md:grid-cols-2 print:mb-4 print:gap-4">
              <div className="rounded-xl border border-gray-200 p-4 print:border-gray-300 print:p-3">
                <h3 className="mb-3 pl-2 text-left text-xl font-bold text-gray-900 print:mb-2 print:text-lg">
                  Marketing Information
                </h3>
                {reportData.referralDistribution.length > 0 ? (
                  renderCenteredPieChart(reportData.referralDistribution)
                ) : (
                  <div className="py-8 text-center text-gray-500">
                    No data available
                  </div>
                )}
              </div>
              <div className="rounded-xl border border-gray-200 p-4 print:border-gray-300 print:p-3">
                <h3 className="mb-3 pl-2 text-left text-xl font-bold text-gray-900 print:mb-2 print:text-lg">
                  Additional Requirements
                </h3>
                {reportData.disabilityDistribution.length > 0 ? (
                  renderCenteredPieChart(reportData.disabilityDistribution)
                ) : (
                  <div className="py-8 text-center text-gray-500">
                    No data available
                  </div>
                )}
              </div>
            </div>

            {/* Program Data Table */}
            <div className="mb-6 min-w-0 rounded-xl border border-gray-200 p-2 sm:p-4 lg:p-6 print:border-gray-300 print:p-4">
              <h3
                id="report-program-details"
                className="mb-4 text-xl font-bold text-gray-900 print:break-after-avoid"
              >
                Program Details
              </h3>
              <ReportTable
                headingId="report-program-details"
                rows={reportData.programData}
                emptyMessage="No program data available for the selected filters"
                columns={[
                  {
                    label: "Program",
                    width: 20,
                    render: (program) => program.program,
                  },
                  {
                    label: "Category",
                    width: 17,
                    render: (program) => program.category,
                  },
                  {
                    label: "Sessions Held",
                    width: 14,
                    numeric: true,
                    render: (program) => program.sessionsHeld,
                  },
                  {
                    label: "Unique Participants",
                    width: 17,
                    numeric: true,
                    render: (program) => program.uniqueParticipants,
                  },
                  {
                    label: "Attendances",
                    width: 16,
                    numeric: true,
                    render: (program) => program.attendances,
                  },
                  {
                    label: "Attendance Rate",
                    width: 16,
                    numeric: true,
                    render: (program) =>
                      `${program.attendanceRate.toFixed(1)}%`,
                  },
                ]}
              />
            </div>

            {/* Participants Table */}
            <div className="min-w-0 rounded-xl border border-gray-200 p-2 sm:p-4 lg:p-6 print:border-gray-300 print:p-4">
              <div className="mb-4 flex flex-wrap items-end justify-between gap-3 print:break-after-avoid">
                <div>
                  <h3
                    id="report-participants"
                    className="text-xl font-bold text-gray-900"
                  >
                    Participants
                  </h3>
                  <p className="mt-1 text-sm text-gray-600">
                    {reportData.participantRows.length} participant
                    {reportData.participantRows.length === 1 ? "" : "s"} in this
                    report
                  </p>
                </div>
                <div className="flex items-center gap-4 text-sm font-medium text-gray-700">
                  <span className="inline-flex items-center gap-2">
                    <span className="h-3 w-3 rounded-full bg-green-500" />
                    Active
                  </span>
                  <span className="inline-flex items-center gap-2">
                    <span className="h-3 w-3 rounded-full bg-gray-400" />
                    Inactive
                  </span>
                </div>
              </div>
              <ReportTable
                headingId="report-participants"
                rows={reportData.participantRows}
                emptyMessage="No participants match the selected filters"
                columns={[
                  {
                    label: "Name",
                    width: 17,
                    render: (participant) => (
                      <>
                        <span
                          className={`mr-1 inline-block size-2 rounded-full sm:mr-2 sm:size-3 ${
                            participant.status === "Active"
                              ? "bg-green-500"
                              : "bg-gray-400"
                          }`}
                          aria-hidden="true"
                        />
                        {participant.name}
                        <span className="sr-only">({participant.status})</span>
                      </>
                    ),
                  },
                  {
                    label: "Email",
                    width: 21,
                    render: (participant) => participant.email,
                  },
                  {
                    label: "Culture",
                    width: 13,
                    render: (participant) => participant.culture,
                  },
                  {
                    label: "Language",
                    width: 14,
                    render: (participant) => participant.language,
                  },
                  {
                    label: "ATSI Information",
                    width: 15,
                    render: (participant) => participant.atsiInformation,
                  },
                  {
                    label: "Communication Preferences",
                    width: 20,
                    render: (participant) =>
                      participant.communicationPreferences,
                  },
                ]}
              />
            </div>
          </div>
        )}
      </div>
    </Layout>
  )
}

const REPORT_MONTHS = Array.from({ length: 12 }, (_, month) =>
  new Date(2000, month, 1).toLocaleDateString(undefined, { month: "long" }),
)

function ReportDatePicker({
  id,
  label,
  value,
  invalid,
  onChange,
}: {
  id: string
  label: string
  value: string
  invalid: boolean
  onChange: (value: string) => void
}) {
  const selected = isReportDate(value) ? parseISO(value) : undefined
  const [open, setOpen] = useState(false)
  const [month, setMonth] = useState(() => selected ?? new Date())
  const year = month.getFullYear()
  const currentYear = new Date().getFullYear()
  const firstYear = Math.min(1900, year)
  const lastYear = Math.max(currentYear + 10, year)
  const selectClass =
    "min-h-11 w-full rounded-lg border border-gray-300 bg-white px-2 text-sm text-[#152238] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-teal-700"

  return (
    <div className="min-w-0">
      <label
        id={`${id}-label`}
        htmlFor={id}
        className="mb-3 block text-[1.1rem] font-bold text-[#152238]"
      >
        {label}
      </label>
      <Popover
        open={open}
        onOpenChange={(nextOpen) => {
          if (nextOpen) setMonth(selected ?? new Date())
          setOpen(nextOpen)
        }}
      >
        <PopoverTrigger
          id={id}
          aria-labelledby={`${id}-label ${id}-value`}
          aria-invalid={invalid}
          aria-describedby={invalid ? "report-date-error" : undefined}
          className="flex h-[66px] w-full items-center justify-between gap-2 rounded-[20px] border border-[#d9d9d9] bg-white px-3 text-left text-[0.98rem] text-[#152238] hover:border-teal-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 sm:px-4"
        >
          <CalendarDays className="size-4 shrink-0" aria-hidden="true" />
          <span id={`${id}-value`} className="min-w-0 flex-1">
            {selected ? displayReportDate(value) : "Select a date"}
          </span>
          <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={8}
          collisionPadding={4}
          aria-label={`Choose ${label.toLowerCase()}`}
          className="max-h-[var(--radix-popover-content-available-height)] w-[min(330px,calc(100vw_-_8px))] overflow-y-auto rounded-xl border-gray-300 bg-white p-0 text-[#152238] motion-reduce:animate-none"
        >
          <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-2 px-3 pt-3">
            <select
              aria-label={`${label} month`}
              value={month.getMonth()}
              className={selectClass}
              onChange={(event) =>
                setMonth(new Date(year, Number(event.target.value), 1))
              }
            >
              {REPORT_MONTHS.map((name, index) => (
                <option key={name} value={index}>
                  {name}
                </option>
              ))}
            </select>
            <select
              aria-label={`${label} year`}
              value={year}
              className={selectClass}
              onChange={(event) =>
                setMonth(
                  new Date(Number(event.target.value), month.getMonth(), 1),
                )
              }
            >
              {Array.from(
                { length: lastYear - firstYear + 1 },
                (_, index) => lastYear - index,
              ).map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>
          <Calendar
            mode="single"
            required
            selected={selected}
            month={month}
            onMonthChange={setMonth}
            fromYear={firstYear}
            toYear={lastYear}
            weekStartsOn={1}
            showOutsideDays={false}
            onSelect={(date) => {
              if (!date) return
              onChange(localReportDate(date))
              setOpen(false)
            }}
            className="p-0 pb-2 pt-1"
            classNames={{
              caption: "sr-only",
              nav: "hidden",
              table: "w-full table-fixed border-collapse",
              head_row: "table-row",
              head_cell: "h-8 text-center text-sm font-medium text-gray-700",
              row: "table-row",
              cell: "p-0 text-center",
              day: "h-11 w-full rounded-lg text-sm hover:bg-teal-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-teal-700",
              day_selected:
                "bg-teal-700 text-white hover:bg-teal-800 focus-visible:outline-white",
              day_today: "font-bold underline underline-offset-4",
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  )
}

function ReportTable<Row extends { id: string }>({
  headingId,
  rows,
  columns,
  emptyMessage,
}: {
  headingId: string
  rows: Row[]
  columns: {
    label: string
    width: number
    render: (row: Row) => ReactNode
    numeric?: boolean
  }[]
  emptyMessage: string
}) {
  return (
    <table
      aria-labelledby={headingId}
      className="w-full table-fixed border-collapse text-left text-sm leading-snug text-gray-700"
    >
      <colgroup>
        {columns.map(({ label, width }) => (
          <col key={label} style={{ width: `${width}%` }} />
        ))}
      </colgroup>
      <thead className="bg-gray-50">
        <tr className="border-b border-gray-200">
          {columns.map(({ label, numeric }) => (
            <th
              key={label}
              scope="col"
              className={`hyphens-auto px-0.5 py-2 align-top font-semibold text-gray-900 [overflow-wrap:anywhere] sm:px-2 sm:py-3 print:px-2 ${
                numeric ? "text-right" : ""
              }`}
            >
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td colSpan={columns.length} className="px-2 py-8 text-center">
              {emptyMessage}
            </td>
          </tr>
        ) : (
          rows.map((row) => (
            <tr
              key={row.id}
              className="border-b border-gray-200 hover:bg-gray-50 print:break-inside-avoid"
            >
              {columns.map(({ label, numeric, render }, index) => {
                const Cell = index === 0 ? "th" : "td"
                return (
                  <Cell
                    key={label}
                    scope={index === 0 ? "row" : undefined}
                    className={`px-0.5 py-2 align-top [overflow-wrap:anywhere] sm:px-2 sm:py-3 print:px-2 ${
                      numeric ? "text-right tabular-nums" : ""
                    } ${index === 0 ? "font-semibold text-gray-900" : ""}`}
                  >
                    {render(row)}
                  </Cell>
                )
              })}
            </tr>
          ))
        )}
      </tbody>
    </table>
  )
}
