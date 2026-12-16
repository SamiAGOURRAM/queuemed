/**
 * Patient Medical Profile Repository Port — allergies, problem list, current
 * medications, and the aggregated medical-passport read model. PHI data.
 */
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

export interface IPatientMedicalProfileRepository {
  listActiveAllergies(patientId: string): Promise<PatientAllergy[]>;
  listAllergyHistory(patientId: string): Promise<PatientAllergy[]>;
  createAllergy(input: CreatePatientAllergyInput): Promise<PatientAllergy>;
  /** Returns null when the allergy id doesn't exist (the service maps to NotFoundError). */
  deactivateAllergy(input: DeactivateAllergyInput): Promise<PatientAllergy | null>;

  /** Aggregated allergies + active problems + current medications, via RPC. */
  getMedicalPassport(patientId: string): Promise<PatientMedicalPassport>;

  listActiveProblems(patientId: string): Promise<PatientProblem[]>;
  addProblem(input: CreatePatientProblemInput): Promise<PatientProblem | null>;
  resolveProblem(input: ResolvePatientProblemInput): Promise<PatientProblem | null>;

  listCurrentMedications(patientId: string): Promise<PatientCurrentMedication[]>;
  addCurrentMedication(input: CreatePatientCurrentMedicationInput): Promise<PatientCurrentMedication | null>;
  stopCurrentMedication(input: StopPatientCurrentMedicationInput): Promise<PatientCurrentMedication | null>;
}
