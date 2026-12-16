/**
 * ReferralService — unit tests. Pure `computeAnalytics` derivation + repository
 * delegation (fake repo, no Supabase).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ReferralService } from './ReferralService.js';
import { ConsoleLogger } from '../../ports/logger.js';
import type { IReferralRepository } from '../../ports/repositories/IReferralRepository.js';
import type { Referral } from '../../types.js';

const logger = new ConsoleLogger();

function makeReferral(overrides: Partial<Referral> = {}): Referral {
  return {
    id: 'ref-1', patientId: 'patient-1', clinicId: 'clinic-1', sourceStaffId: 'staff-1',
    sourceDoctorName: 'Dr. Source', targetDoctorName: 'Dr. Target', targetSpecialty: null,
    targetClinicId: null, targetClinicName: null, reason: 'Test', notes: null, status: 'pending',
    linkedAppointmentId: null, responseNotes: null, respondedAt: null,
    createdAt: '2026-06-03T12:00:00Z', updatedAt: '2026-06-03T12:00:00Z', ...overrides,
  };
}

function makeRepo(overrides: Partial<Record<keyof IReferralRepository, ReturnType<typeof vi.fn>>> = {}) {
  return {
    create: vi.fn().mockResolvedValue('new-id'),
    respond: vi.fn().mockResolvedValue(true),
    cancel: vi.fn().mockResolvedValue(true),
    getByPatient: vi.fn().mockResolvedValue([]),
    ...overrides,
  } as unknown as IReferralRepository & Record<string, ReturnType<typeof vi.fn>>;
}

describe('ReferralService.computeAnalytics', () => {
  const svc = new ReferralService(makeRepo(), logger);

  it('returns zero analytics for an empty array', () => {
    const r = svc.computeAnalytics([]);
    expect(r.totalReferrals).toBe(0);
    expect(r.conversionRate).toBe(0);
  });

  it('counts referrals by status', () => {
    const r = svc.computeAnalytics([
      makeReferral({ status: 'pending' }),
      makeReferral({ id: 'r2', status: 'accepted' }),
      makeReferral({ id: 'r3', status: 'declined' }),
      makeReferral({ id: 'r4', status: 'completed' }),
      makeReferral({ id: 'r5', status: 'cancelled' }),
    ]);
    expect(r.totalReferrals).toBe(5);
    expect(r.pendingReferrals).toBe(1);
    expect(r.acceptedReferrals).toBe(1);
    expect(r.declinedReferrals).toBe(1);
    expect(r.completedReferrals).toBe(1);
    expect(r.cancelledReferrals).toBe(1);
  });

  it('computes conversion rate (accepted / responded)', () => {
    const r = svc.computeAnalytics([
      makeReferral({ id: 'r1', status: 'accepted' }),
      makeReferral({ id: 'r2', status: 'accepted' }),
      makeReferral({ id: 'r3', status: 'declined' }),
    ]);
    expect(r.conversionRate).toBeCloseTo(0.67, 1);
  });

  it('returns 0 conversion rate when there are no responses', () => {
    const r = svc.computeAnalytics([
      makeReferral({ id: 'r1', status: 'pending' }),
      makeReferral({ id: 'r2', status: 'cancelled' }),
    ]);
    expect(r.conversionRate).toBe(0);
  });
});

describe('ReferralService delegation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('delegates create/respond/cancel/getByPatient to the repository', async () => {
    const repo = makeRepo();
    const svc = new ReferralService(repo, logger);

    await svc.createReferral({ patientId: 'p', clinicId: 'c', sourceStaffId: 's', targetDoctorName: 'd', reason: 'r' });
    await svc.respondToReferral({ referralId: 'ref', newStatus: 'accepted' });
    await svc.cancelReferral('ref');
    await svc.getPatientReferrals('p', 'c');

    expect(repo.create).toHaveBeenCalled();
    expect(repo.respond).toHaveBeenCalledWith({ referralId: 'ref', newStatus: 'accepted' });
    expect(repo.cancel).toHaveBeenCalledWith('ref');
    expect(repo.getByPatient).toHaveBeenCalledWith('p', 'c');
  });
});
