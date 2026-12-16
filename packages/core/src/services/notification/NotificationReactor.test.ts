/**
 * NotificationReactor — unit tests.
 *
 * Covers the reactor's job: turn a queue domain event into INotifier dispatches
 * via the recipient resolver. Key guarantees:
 *  - agent/UI parity: the same event yields the same dispatch regardless of the
 *    event's origin (the reactor only sees a DomainEvent, never the caller);
 *  - no recipient ⇒ skip (not fail);
 *  - delivery failures never throw out of `handle` (fire-and-forget);
 *  - the TURN_APPROACHING derivation (moved from the web handler) fires on a
 *    near-front position crossing and does NOT double with POSITION_UPDATE.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NotificationReactor } from './NotificationReactor.js';
import { NotificationDecisionEngine } from './NotificationDecisionEngine.js';
import { QueueEventType } from '../../events/queueEvents.js';
import { NotificationType } from '../../types/notification.js';
import type { DomainEvent } from '../../ports/eventBus.js';
import type { ILogger } from '../../ports/logger.js';
import type { INotifier, NotifyResult } from '../../ports/notifier.js';
import type { IRecipientResolver, NotifyRoute } from '../../ports/recipientResolver.js';

const silentLogger: ILogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

const route: NotifyRoute = {
  channel: 'sms',
  phoneNumber: '+212600000000',
  preferredLanguage: 'ar',
};

function makeReactor(overrides?: {
  resolve?: (patientId: string) => Promise<NotifyRoute | null>;
  notify?: (req: unknown) => Promise<NotifyResult>;
}) {
  const notify = vi.fn(overrides?.notify ?? (async () => ({ id: 'n1', status: 'sent' as const })));
  const resolver: IRecipientResolver = {
    resolveForPatient: vi.fn(overrides?.resolve ?? (async () => route)),
  };
  const notifier: INotifier = { notify };
  const reactor = new NotificationReactor(
    new NotificationDecisionEngine(),
    resolver,
    notifier,
    silentLogger,
  );
  return { reactor, notify, resolver };
}

function event(eventType: QueueEventType, payload: Record<string, unknown>): DomainEvent {
  return {
    eventId: 'evt-1',
    eventType,
    timestamp: new Date(),
    clinicId: 'clinic-1',
    payload,
  };
}

const calledEvent = () =>
  event(QueueEventType.PATIENT_CALLED, {
    appointmentId: 'apt-1',
    patientId: 'patient-1',
    clinicId: 'clinic-1',
    queuePosition: 1,
  });

describe('NotificationReactor', () => {
  beforeEach(() => vi.clearAllMocks());

  it('resolves the recipient and dispatches a notification for a queue event', async () => {
    const { reactor, notify, resolver } = makeReactor();

    await reactor.handle(calledEvent());

    expect(resolver.resolveForPatient).toHaveBeenCalledWith('patient-1');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        patientId: 'patient-1',
        appointmentId: 'apt-1',
        clinicId: 'clinic-1',
        channel: 'sms',
        type: NotificationType.YOUR_TURN,
        phoneNumber: '+212600000000',
        language: 'ar',
      }),
    );
  });

  it('produces identical dispatch regardless of event origin (agent/UI parity)', async () => {
    const a = makeReactor();
    const b = makeReactor();

    // Same logical event, two independent "origins" — the reactor only sees a
    // DomainEvent, so the dispatch must be identical.
    await a.reactor.handle(calledEvent());
    await b.reactor.handle({ ...calledEvent(), eventId: 'evt-from-agent' });

    expect(a.notify.mock.calls[0][0]).toMatchObject(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (b.notify.mock.calls[0][0] as any),
    );
  });

  it('skips delivery (does not fail) when the patient has no reachable channel', async () => {
    const { reactor, notify } = makeReactor({ resolve: async () => null });

    await expect(reactor.handle(calledEvent())).resolves.toBeUndefined();
    expect(notify).not.toHaveBeenCalled();
  });

  it('never throws when delivery fails (fire-and-forget)', async () => {
    const { reactor, notify } = makeReactor({
      notify: async () => {
        throw new Error('provider down');
      },
    });

    await expect(reactor.handle(calledEvent())).resolves.toBeUndefined();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('emits no instruction for an unmapped event type', async () => {
    const { reactor, notify } = makeReactor();
    await reactor.handle(event(QueueEventType.PATIENT_RETURNED, { patientId: 'p1', clinicId: 'c1' }));
    expect(notify).not.toHaveBeenCalled();
  });

  it('derives ALMOST_YOUR_TURN on a near-front position crossing, without doubling POSITION_UPDATE', async () => {
    const { reactor, notify } = makeReactor();

    await reactor.handle(
      event(QueueEventType.QUEUE_POSITION_CHANGED, {
        appointmentId: 'apt-1',
        patientId: 'patient-1',
        clinicId: 'clinic-1',
        previousPosition: 4,
        newPosition: 2,
      }),
    );

    const types = notify.mock.calls.map((c) => (c[0] as { type: string }).type);
    expect(types).toContain(NotificationType.ALMOST_YOUR_TURN);
    expect(types).not.toContain(NotificationType.POSITION_UPDATE);
  });

  it('sends a POSITION_UPDATE (not turn-approaching) on a non-crossing forward move', async () => {
    const { reactor, notify } = makeReactor();

    // 5 -> 3: moved closer and near the front, but stays above the
    // near-front threshold (3 > 2) ⇒ POSITION_UPDATE, no ALMOST_YOUR_TURN.
    await reactor.handle(
      event(QueueEventType.QUEUE_POSITION_CHANGED, {
        appointmentId: 'apt-1',
        patientId: 'patient-1',
        clinicId: 'clinic-1',
        previousPosition: 5,
        newPosition: 3,
      }),
    );

    const types = notify.mock.calls.map((c) => (c[0] as { type: string }).type);
    expect(types).toEqual([NotificationType.POSITION_UPDATE]);
  });
});
