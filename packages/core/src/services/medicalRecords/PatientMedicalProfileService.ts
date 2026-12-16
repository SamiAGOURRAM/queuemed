/**
 * Patient Medical Profile Service (SSOT) — allergies, problem list, current
 * medications, and the aggregated medical-passport view. PHI: validation +
 * orchestration only; row mapping lives in the repository adapter.
 */
import type { IPatientMedicalProfileRepository } from '../../ports/repositories/IPatientMedicalProfileRepository.js';
import type { ILogger } from '../../ports/logger.js';
import type {
  CreatePatientAllergyInput,
  CreatePatientCurrentMedicationInput,
  CreatePatientProblemInput,
  DeactivateAllergyInput,
  PatientAllergy,
  PatientCurrentMedication,
  PatientMedicalPassport,
  PatientProblem,
  ResolvePatientProblemInput,
  StopPatientCurrentMedicationInput,
} from '../../types.js';
import { NotFoundError, ValidationError } from '../../errors.js';
import { BaseService } from '../BaseService.js';

export class PatientMedicalProfileService extends BaseService {
  constructor(
    private readonly repository: IPatientMedicalProfileRepository,
    logger: ILogger,
  ) {
    super(logger);
  }

  async listActiveAllergies(patientId: string): Promise<PatientAllergy[]> {
    return this.executeWithLogging('listActiveAllergies', { service: 'PatientMedicalProfileService', patientId },
      () => this.repository.listActiveAllergies(patientId));
  }

  async listAllergyHistory(patientId: string): Promise<PatientAllergy[]> {
    return this.executeWithLogging('listAllergyHistory', { service: 'PatientMedicalProfileService', patientId },
      () => this.repository.listAllergyHistory(patientId));
  }

  async createAllergy(input: CreatePatientAllergyInput): Promise<PatientAllergy> {
    if (!input.substance?.trim()) {
      throw new ValidationError('Allergy substance is required');
    }
    return this.executeWithLogging('createAllergy', { service: 'PatientMedicalProfileService', patientId: input.patientId },
      () => this.repository.createAllergy({ ...input, substance: input.substance.trim() }));
  }

  async deactivateAllergy(input: DeactivateAllergyInput): Promise<PatientAllergy> {
    return this.executeWithLogging('deactivateAllergy', { service: 'PatientMedicalProfileService', allergyId: input.allergyId }, async () => {
      const allergy = await this.repository.deactivateAllergy(input);
      if (!allergy) throw new NotFoundError('PatientAllergy', input.allergyId);
      return allergy;
    });
  }

  async getMedicalPassport(patientId: string): Promise<PatientMedicalPassport> {
    return this.executeWithLogging('getMedicalPassport', { service: 'PatientMedicalProfileService', patientId },
      () => this.repository.getMedicalPassport(patientId));
  }

  async listActiveProblems(patientId: string): Promise<PatientProblem[]> {
    return this.executeWithLogging('listActiveProblems', { service: 'PatientMedicalProfileService', patientId },
      () => this.repository.listActiveProblems(patientId));
  }

  async addProblem(input: CreatePatientProblemInput): Promise<PatientProblem> {
    if (!input.problemName?.trim()) {
      throw new ValidationError('Problem name is required');
    }
    return this.executeWithLogging('addProblem', { service: 'PatientMedicalProfileService', patientId: input.patientId }, async () => {
      const problem = await this.repository.addProblem({ ...input, problemName: input.problemName.trim() });
      if (!problem) throw new NotFoundError('Patient problem', input.patientId);
      return problem;
    });
  }

  async resolveProblem(input: ResolvePatientProblemInput): Promise<PatientProblem> {
    return this.executeWithLogging('resolveProblem', { service: 'PatientMedicalProfileService', problemId: input.problemId }, async () => {
      const problem = await this.repository.resolveProblem(input);
      if (!problem) throw new NotFoundError('Patient problem', input.problemId);
      return problem;
    });
  }

  async listCurrentMedications(patientId: string): Promise<PatientCurrentMedication[]> {
    return this.executeWithLogging('listCurrentMedications', { service: 'PatientMedicalProfileService', patientId },
      () => this.repository.listCurrentMedications(patientId));
  }

  async addCurrentMedication(input: CreatePatientCurrentMedicationInput): Promise<PatientCurrentMedication> {
    if (!input.medicationName?.trim()) {
      throw new ValidationError('Medication name is required');
    }
    return this.executeWithLogging('addCurrentMedication', { service: 'PatientMedicalProfileService', patientId: input.patientId }, async () => {
      const medication = await this.repository.addCurrentMedication({ ...input, medicationName: input.medicationName.trim() });
      if (!medication) throw new NotFoundError('Current medication', input.patientId);
      return medication;
    });
  }

  async stopCurrentMedication(input: StopPatientCurrentMedicationInput): Promise<PatientCurrentMedication> {
    return this.executeWithLogging('stopCurrentMedication', { service: 'PatientMedicalProfileService', medicationId: input.medicationId }, async () => {
      const medication = await this.repository.stopCurrentMedication(input);
      if (!medication) throw new NotFoundError('Current medication', input.medicationId);
      return medication;
    });
  }
}
