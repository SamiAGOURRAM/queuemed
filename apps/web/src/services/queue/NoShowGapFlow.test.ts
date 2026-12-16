import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eventBus } from '../shared/events/EventBus';
import { NoShowDetectorService } from './NoShowDetectorService';
import { QueueService } from './QueueService';
import { coreContainer } from '../core/coreContainer';
import { QueueEventType } from './events/QueueEvents';
import { AppointmentStatus } from './models/QueueModels';
import { createMockQueueEntry } from '../../test/utils/testHelpers';

// NoShowDetector is web timer/realtime wiring: its responsibility is to detect a
// grace-expired absent patient, auto-transition it to NO_SHOW, and hand the freed
// slot to core's GapManager. The gap-fill internals (early-bird/waitlist) are core
// GapManager's responsibility, covered by core's GapManagerService.test.ts — here
// we assert the delegation, not those internals.
describe('No-show to gap-fill delegation', () => {
  let service: NoShowDetectorService;
  let eventHandlers: Map<string, (event: any) => Promise<void> | void>;

  let getAbsentPatients: ReturnType<typeof vi.fn>;
  let getPendingGraceExpiries: ReturnType<typeof vi.fn>;
  let autoMarkNoShow: ReturnType<typeof vi.fn>;
  let handleGapSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T10:00:00.000Z'));

    eventHandlers = new Map();
    vi.mocked(eventBus.subscribe).mockImplementation((eventType: string, handler: any) => {
      eventHandlers.set(eventType, handler);
      return vi.fn();
    });

    getAbsentPatients = vi.fn().mockResolvedValue([]);
    getPendingGraceExpiries = vi.fn().mockResolvedValue([]);

    autoMarkNoShow = vi.fn().mockResolvedValue(
      createMockQueueEntry({
        id: 'appointment-1',
        clinicId: 'clinic-1',
        staffId: 'staff-1',
        status: AppointmentStatus.NO_SHOW,
        estimatedDurationMinutes: 20,
      })
    );

    handleGapSpy = vi.spyOn(coreContainer.gapManager, 'handleGap').mockResolvedValue(undefined);

    // Reads now go through core (coreContainer.queue); inject a mock
    // AbsenceReader with the two reads the detector needs.
    const mockAbsenceReader = {
      getAbsentPatients,
      getPendingGraceExpiries,
    };

    const mockQueueService: Partial<QueueService> = {
      autoMarkNoShow,
    };

    service = new NoShowDetectorService(
      mockAbsenceReader,
      mockQueueService as QueueService
    );
  });

  afterEach(() => {
    service?.cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function emitEvent(eventType: QueueEventType, event: any): Promise<void> {
    const handler = eventHandlers.get(eventType);
    expect(handler).toBeDefined();
    await handler?.(event);
  }

  it('auto-no-shows then delegates the freed slot to core GapManager', async () => {
    service.initialize('clinic-1', 'fallback-staff');

    await emitEvent(QueueEventType.PATIENT_MARKED_ABSENT, {
      eventId: 'evt-absent-no-show-flow',
      eventType: QueueEventType.PATIENT_MARKED_ABSENT,
      timestamp: new Date(),
      clinicId: 'clinic-1',
      appointmentId: 'appointment-1',
      payload: {
        appointmentId: 'appointment-1',
        patientId: 'patient-1',
        clinicId: 'clinic-1',
        markedBy: 'staff-1',
        markedAt: new Date().toISOString(),
        previousPosition: 1,
        gracePeriodEndsAt: new Date(Date.now() + 60_000).toISOString(),
      },
    });

    await vi.advanceTimersByTimeAsync(60_001);

    expect(autoMarkNoShow).toHaveBeenCalledWith('appointment-1');
    expect(handleGapSpy).toHaveBeenCalledWith(
      'clinic-1',
      expect.any(Date),
      expect.any(Date),
      'staff-1',
      expect.any(Function),
    );
  });
});
