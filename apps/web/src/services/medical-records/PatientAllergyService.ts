/**
 * Patient Allergy Service — thin web facade over @queuemed/core.
 *
 * All allergy domain logic and data access live in `@queuemed/core`
 * (`PatientMedicalProfileService` + `IPatientMedicalProfileRepository`), the
 * SSOT. This class only delegates so existing UI imports keep working.
 */
import { coreContainer } from '../core/coreContainer';
import type {
  CreatePatientAllergyInput,
  DeactivateAllergyInput,
  PatientAllergy,
} from '@queuemed/core';

export type {
  PatientAllergy,
  PatientAllergySeverity,
  PatientAllergySource,
  CreatePatientAllergyInput,
  DeactivateAllergyInput,
} from '@queuemed/core';

const coreProfile = coreContainer.patientMedicalProfile;

export class PatientAllergyService {
  listActive(patientId: string): Promise<PatientAllergy[]> {
    return coreProfile.listActiveAllergies(patientId);
  }

  listAll(patientId: string): Promise<PatientAllergy[]> {
    return coreProfile.listAllergyHistory(patientId);
  }

  create(input: CreatePatientAllergyInput): Promise<PatientAllergy> {
    return coreProfile.createAllergy(input);
  }

  deactivate(input: DeactivateAllergyInput): Promise<PatientAllergy> {
    return coreProfile.deactivateAllergy(input);
  }
}

export const patientAllergyService = new PatientAllergyService();
