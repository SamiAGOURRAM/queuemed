/**
 * Patient Medical Passport Service — thin web facade over @queuemed/core.
 *
 * All problem-list/current-medication/passport domain logic and data access
 * live in `@queuemed/core` (`PatientMedicalProfileService` +
 * `IPatientMedicalProfileRepository`), the SSOT. This class only delegates.
 */
import { coreContainer } from '../core/coreContainer';
import type {
  CreatePatientCurrentMedicationInput,
  CreatePatientProblemInput,
  PatientCurrentMedication,
  PatientMedicalPassport,
  PatientProblem,
  ResolvePatientProblemInput,
  StopPatientCurrentMedicationInput,
} from '@queuemed/core';

export type {
  CreatePatientCurrentMedicationInput,
  CreatePatientProblemInput,
  PatientCurrentMedication,
  PatientMedicalPassport,
  PatientPassportAllergy,
  PatientProblem,
  ResolvePatientProblemInput,
  StopPatientCurrentMedicationInput,
} from '@queuemed/core';

const coreProfile = coreContainer.patientMedicalProfile;

export class PatientMedicalPassportService {
  getMedicalPassport(patientId: string): Promise<PatientMedicalPassport> {
    return coreProfile.getMedicalPassport(patientId);
  }

  listActiveProblems(patientId: string): Promise<PatientProblem[]> {
    return coreProfile.listActiveProblems(patientId);
  }

  addProblem(input: CreatePatientProblemInput): Promise<PatientProblem> {
    return coreProfile.addProblem(input);
  }

  resolveProblem(input: ResolvePatientProblemInput): Promise<PatientProblem> {
    return coreProfile.resolveProblem(input);
  }

  listCurrentMedications(patientId: string): Promise<PatientCurrentMedication[]> {
    return coreProfile.listCurrentMedications(patientId);
  }

  addCurrentMedication(input: CreatePatientCurrentMedicationInput): Promise<PatientCurrentMedication> {
    return coreProfile.addCurrentMedication(input);
  }

  stopCurrentMedication(input: StopPatientCurrentMedicationInput): Promise<PatientCurrentMedication> {
    return coreProfile.stopCurrentMedication(input);
  }
}

export const patientMedicalPassportService = new PatientMedicalPassportService();
