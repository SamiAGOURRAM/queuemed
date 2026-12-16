/**
 * ClinicService — clinic-resource CRUD use-cases. Asserts validation
 * (name required, capacity normalized to a positive integer) and delegation.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { ClinicService } from './ClinicService.js';
import { ValidationError } from '../../errors.js';
import type { IClinicRepository } from '../../ports/repositories/IClinicRepository.js';
import type { ILogger } from '../../ports/logger.js';
import type { ClinicResource } from '../../types.js';

const logger: ILogger = {
  debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(),
  setContext: vi.fn(), clearContext: vi.fn(),
};

const resource: ClinicResource = {
  id: 'r1', clinicId: 'c1', name: 'Room 1', resourceType: 'room',
  capacity: 1, displayOrder: 0, isActive: true, notes: null,
};

function makeService(repo?: Partial<IClinicRepository>) {
  const repository = {
    listResources: vi.fn().mockResolvedValue([resource]),
    createResource: vi.fn().mockResolvedValue(resource),
    updateResource: vi.fn().mockResolvedValue(undefined),
    deleteResource: vi.fn().mockResolvedValue(undefined),
    ...repo,
  } as unknown as IClinicRepository;
  return { service: new ClinicService(repository, logger), repository };
}

describe('ClinicService resources', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists resources', async () => {
    const { service, repository } = makeService();
    await expect(service.listResources('c1')).resolves.toEqual([resource]);
    expect(repository.listResources).toHaveBeenCalledWith('c1');
  });

  it('rejects creating a resource with a blank name', async () => {
    const { service, repository } = makeService();
    await expect(
      service.createResource({ clinicId: 'c1', name: '  ', resourceType: 'room', capacity: 2 }),
    ).rejects.toThrow(ValidationError);
    expect(repository.createResource).not.toHaveBeenCalled();
  });

  it('normalizes capacity to a positive integer on create', async () => {
    const { service, repository } = makeService();
    await service.createResource({ clinicId: 'c1', name: 'Room 2', resourceType: 'room', capacity: 0 });
    expect(repository.createResource).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Room 2', capacity: 1 }),
    );
  });

  it('rejects updating a resource with a blank name', async () => {
    const { service, repository } = makeService();
    await expect(
      service.updateResource('r1', 'c1', {
        name: '', resourceType: 'room', capacity: 1, isActive: true, displayOrder: 0,
      }),
    ).rejects.toThrow(ValidationError);
    expect(repository.updateResource).not.toHaveBeenCalled();
  });

  it('deletes a resource', async () => {
    const { service, repository } = makeService();
    await service.deleteResource('r1', 'c1');
    expect(repository.deleteResource).toHaveBeenCalledWith('r1', 'c1');
  });

  it('getClinicsByIds de-duplicates ids and drops blanks before querying', async () => {
    const { service, repository } = makeService({ getByIds: vi.fn().mockResolvedValue([]) });
    await service.getClinicsByIds(['c1', 'c1', '', '  ', 'c2']);
    expect(repository.getByIds).toHaveBeenCalledWith(['c1', 'c2']);
  });

  it('getClinicsByIds skips the round-trip for an empty set', async () => {
    const { service, repository } = makeService({ getByIds: vi.fn().mockResolvedValue([]) });
    await expect(service.getClinicsByIds([])).resolves.toEqual([]);
    expect(repository.getByIds).not.toHaveBeenCalled();
  });
});
