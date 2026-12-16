/**
 * Day-closure Service — end-of-day finalization use-cases.
 *
 * Owns the input rules (required identifiers, default closure date); the bulk
 * status transitions + report persistence + authorization live behind the
 * repository's RPCs. Shared by the clinic UI and any future surface (e.g. an
 * ops agent that closes the day).
 */
import type { ILogger } from '../../ports/logger.js';
import type { IDayClosureRepository } from '../../ports/repositories/IDayClosureRepository.js';
import type {
  DayClosurePreview,
  DayClosureReport,
  EndDayInput,
  EndDayResult,
} from '../../types.js';
import { ValidationError } from '../../errors.js';
import { BaseService } from '../BaseService.js';

/** Today as YYYY-MM-DD (closure date default). */
function today(): string {
  return new Date().toISOString().split('T')[0];
}

export class DayClosureService extends BaseService {
  constructor(
    private readonly repository: IDayClosureRepository,
    logger: ILogger,
  ) {
    super(logger);
  }

  /** Preview an end-of-day closure (defaults to today). */
  async getPreview(
    staffId: string,
    clinicId: string,
    closureDate: string = today(),
  ): Promise<DayClosurePreview | null> {
    if (!staffId?.trim() || !clinicId?.trim()) {
      throw new ValidationError('Staff ID and clinic ID are required for a closure preview');
    }
    return this.executeWithLogging('getDayClosurePreview', {
      service: 'DayClosureService',
      clinicId,
      staffId,
    }, async () => this.repository.getPreview(staffId, clinicId, closureDate));
  }

  /** Recent closure reports for a clinic (optionally filtered by staff). */
  async getHistory(
    clinicId: string,
    staffId: string | null = null,
    limit: number = 8,
    offset: number = 0,
  ): Promise<DayClosureReport[]> {
    if (!clinicId?.trim()) {
      throw new ValidationError('Clinic ID is required for closure history');
    }
    return this.executeWithLogging('getDayClosureHistory', {
      service: 'DayClosureService',
      clinicId,
    }, async () => this.repository.getHistory(clinicId, staffId, limit, offset));
  }

  /** Perform the end-of-day closure. */
  async endDay(input: EndDayInput): Promise<EndDayResult> {
    if (!input.staffId?.trim() || !input.clinicId?.trim() || !input.performedBy?.trim()) {
      throw new ValidationError('Staff ID, clinic ID, and performer are required to end the day');
    }
    const normalized: EndDayInput = {
      ...input,
      closureDate: input.closureDate?.trim() || today(),
    };
    return this.executeWithLogging('endDayForStaff', {
      service: 'DayClosureService',
      clinicId: input.clinicId,
      staffId: input.staffId,
    }, async () => this.repository.endDay(normalized));
  }
}
