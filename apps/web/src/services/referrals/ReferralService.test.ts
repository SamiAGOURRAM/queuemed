import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReferralService } from './ReferralService';

// ReferralService is now a thin facade over @queuemed/core; the referral domain
// logic (RPC persistence + computeAnalytics) and its unit tests live in core.
// These tests assert the web layer delegates with identical arguments.
const coreCreate = vi.hoisted(() => vi.fn());
const coreRespond = vi.hoisted(() => vi.fn());
const coreCancel = vi.hoisted(() => vi.fn());
const coreGetByPatient = vi.hoisted(() => vi.fn());
const coreComputeAnalytics = vi.hoisted(() => vi.fn());

vi.mock('@queuemed/core', async (importActual) => ({
  ...(await importActual<typeof import('@queuemed/core')>()),
  createServiceContainer: () => ({
    referral: {
      createReferral: coreCreate,
      respondToReferral: coreRespond,
      cancelReferral: coreCancel,
      getPatientReferrals: coreGetByPatient,
      computeAnalytics: coreComputeAnalytics,
    },
  }),
}));

describe('ReferralService (web facade)', () => {
  let service: ReferralService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new ReferralService();
  });

  it('delegates createReferral', async () => {
    coreCreate.mockResolvedValue('ref-new');
    const input = { patientId: 'p', clinicId: 'c', sourceStaffId: 's', targetDoctorName: 'd', reason: 'r' };
    expect(await service.createReferral(input)).toBe('ref-new');
    expect(coreCreate).toHaveBeenCalledWith(input);
  });

  it('delegates respondToReferral', async () => {
    coreRespond.mockResolvedValue(true);
    await service.respondToReferral({ referralId: 'ref', newStatus: 'accepted' });
    expect(coreRespond).toHaveBeenCalledWith({ referralId: 'ref', newStatus: 'accepted' });
  });

  it('delegates cancelReferral', async () => {
    coreCancel.mockResolvedValue(true);
    await service.cancelReferral('ref');
    expect(coreCancel).toHaveBeenCalledWith('ref');
  });

  it('delegates getPatientReferrals', async () => {
    coreGetByPatient.mockResolvedValue([]);
    await service.getPatientReferrals('p', 'c');
    expect(coreGetByPatient).toHaveBeenCalledWith('p', 'c');
  });

  it('delegates computeAnalytics', () => {
    const analytics = { totalReferrals: 0, pendingReferrals: 0, acceptedReferrals: 0, declinedReferrals: 0, completedReferrals: 0, cancelledReferrals: 0, conversionRate: 0 };
    coreComputeAnalytics.mockReturnValue(analytics);
    expect(service.computeAnalytics([])).toBe(analytics);
    expect(coreComputeAnalytics).toHaveBeenCalledWith([]);
  });
});
