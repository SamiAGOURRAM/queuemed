/**
 * Day-closure domain types (end-of-day queue finalization).
 *
 * The `get_day_closure_preview` / `get_day_closure_history` / `end_day_for_staff`
 * RPCs return JSON already shaped in this vocabulary; the adapter passes it
 * through onto these types so every consumer (clinic UI, an ops agent) shares
 * one contract.
 */

/** What an end-of-day closure would do, computed before confirming. */
export interface DayClosurePreview {
  totalAppointments: number;
  waiting: number;
  inProgress: number;
  absent: number;
  completed: number;
  alreadyNoShow: number;
  willMarkNoShow: number;
  willMarkCompleted: number;
}

/** Summary embedded in a persisted closure report. */
export interface DayClosureReportSummary {
  totalAppointments: number;
  waiting: number;
  inProgress: number;
  absent: number;
  completed: number;
  alreadyNoShow: number;
  markedNoShow: number;
  markedCompleted: number;
}

/** A persisted day-closure report (history). */
export interface DayClosureReport {
  id: string;
  clinicId: string;
  staffId: string;
  staffName: string | null;
  closureDate: string;
  closedAt: string;
  reason: string | null;
  notes: string | null;
  summary: DayClosureReportSummary;
}

/** Input for performing an end-of-day closure. */
export interface EndDayInput {
  staffId: string;
  clinicId: string;
  /** YYYY-MM-DD; defaults to today when omitted by the caller. */
  closureDate: string;
  performedBy: string;
  reason?: string;
  notes?: string;
}

/** Outcome of an end-of-day closure. */
export interface EndDayResult {
  summary?: {
    markedNoShow?: number;
    markedCompleted?: number;
  };
  reportId?: string;
}
