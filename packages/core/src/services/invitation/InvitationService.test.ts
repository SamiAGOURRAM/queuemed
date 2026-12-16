/**
 * InvitationService — unit tests. Fake repository: covers the not-found +
 * expiry guards and the status-update delegation.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { InvitationService } from './InvitationService.js';
import { ConsoleLogger } from '../../ports/logger.js';
import { NotFoundError, ValidationError } from '../../errors.js';
import type { IInvitationRepository } from '../../ports/repositories/IInvitationRepository.js';
import type { Invitation } from '../../types.js';

const logger = new ConsoleLogger();

function makeInvitation(overrides: Partial<Invitation> = {}): Invitation {
  return {
    id: 'inv-1',
    clinicId: 'clinic-1',
    fullName: 'Dr Test',
    role: 'doctor',
    status: 'pending',
    invitationToken: 'tok',
    expiresAt: new Date(Date.now() + 60_000),
    invitedBy: 'owner-1',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('InvitationService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns a valid, unexpired invitation', async () => {
    const inv = makeInvitation();
    const repo = {
      getPendingInvitationByToken: vi.fn().mockResolvedValue(inv),
      updateInvitationStatus: vi.fn(),
    } as unknown as IInvitationRepository;
    const svc = new InvitationService(repo, logger);

    expect(await svc.getInvitationByToken('tok')).toBe(inv);
  });

  it('throws NotFoundError when no pending invitation matches', async () => {
    const repo = {
      getPendingInvitationByToken: vi.fn().mockResolvedValue(null),
      updateInvitationStatus: vi.fn(),
    } as unknown as IInvitationRepository;
    const svc = new InvitationService(repo, logger);

    await expect(svc.getInvitationByToken('tok')).rejects.toThrow(NotFoundError);
  });

  it('throws ValidationError when the invitation is expired', async () => {
    const repo = {
      getPendingInvitationByToken: vi.fn().mockResolvedValue(makeInvitation({ expiresAt: new Date(Date.now() - 1000) })),
      updateInvitationStatus: vi.fn(),
    } as unknown as IInvitationRepository;
    const svc = new InvitationService(repo, logger);

    await expect(svc.getInvitationByToken('tok')).rejects.toThrow(ValidationError);
  });

  it('delegates status updates', async () => {
    const updated = makeInvitation({ status: 'accepted' });
    const repo = {
      getPendingInvitationByToken: vi.fn(),
      updateInvitationStatus: vi.fn().mockResolvedValue(updated),
    } as unknown as IInvitationRepository & Record<string, ReturnType<typeof vi.fn>>;
    const svc = new InvitationService(repo, logger);

    const when = new Date();
    const result = await svc.updateInvitationStatus('inv-1', 'accepted', when);

    expect(result.status).toBe('accepted');
    expect(repo.updateInvitationStatus).toHaveBeenCalledWith('inv-1', 'accepted', when);
  });
});
