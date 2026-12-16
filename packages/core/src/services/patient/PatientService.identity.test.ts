/**
 * PatientService — active-patient-by-user resolution. Asserts the blank
 * short-circuit, null pass-through, and delegation.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { PatientService } from './PatientService.js';
import type { IPatientRepository } from '../../ports/repositories/IPatientRepository.js';
import type { ILogger } from '../../ports/logger.js';

const logger: ILogger = {
  debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(),
  setContext: vi.fn(), clearContext: vi.fn(),
};

function makeService(repo?: Partial<IPatientRepository>) {
  const repository = {
    getActiveByUserId: vi.fn().mockResolvedValue(null),
    ...repo,
  } as unknown as IPatientRepository;
  return { service: new PatientService(repository, logger), repository };
}

describe('PatientService.getActivePatientByUser', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns the resolved patient summary', async () => {
    const summary = { id: 'p1', displayName: 'Alice' };
    const { service, repository } = makeService({ getActiveByUserId: vi.fn().mockResolvedValue(summary) });
    await expect(service.getActivePatientByUser('u1')).resolves.toEqual(summary);
    expect(repository.getActiveByUserId).toHaveBeenCalledWith('u1');
  });

  it('passes through null when the user has no patient record', async () => {
    const { service } = makeService();
    await expect(service.getActivePatientByUser('u1')).resolves.toBeNull();
  });

  it('short-circuits a blank user id without hitting the repository', async () => {
    const { service, repository } = makeService();
    await expect(service.getActivePatientByUser('  ')).resolves.toBeNull();
    expect(repository.getActiveByUserId).not.toHaveBeenCalled();
  });
});
