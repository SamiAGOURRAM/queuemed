/**
 * Day-closure Repository Port — end-of-day finalization data access.
 *
 * All operations are privileged RPCs whose business effect (bulk no-show/
 * complete + report persistence) and authorization live server-side.
 */
import type {
  DayClosurePreview,
  DayClosureReport,
  EndDayInput,
  EndDayResult,
} from '../../types.js';

export interface IDayClosureRepository {
  /** Preview what closing the day for a staff member would do (null if none). */
  getPreview(
    staffId: string,
    clinicId: string,
    closureDate: string,
  ): Promise<DayClosurePreview | null>;

  /** Recent closure reports for a clinic (optionally filtered by staff). */
  getHistory(
    clinicId: string,
    staffId: string | null,
    limit: number,
    offset: number,
  ): Promise<DayClosureReport[]>;

  /** Perform the end-of-day closure, returning the outcome summary. */
  endDay(input: EndDayInput): Promise<EndDayResult>;
}
