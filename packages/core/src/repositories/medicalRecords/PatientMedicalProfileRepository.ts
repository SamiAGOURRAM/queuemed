/**
 * Patient Medical Profile Repository - Supabase adapter for allergies,
 * problem list, current medications, and the medical-passport RPC.
 */

import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type { IPatientMedicalProfileRepository } from '../../ports/repositories/IPatientMedicalProfileRepository.js';
import type {
  CreatePatientAllergyInput,
  CreatePatientCurrentMedicationInput,
  CreatePatientProblemInput,
  DeactivateAllergyInput,
  PatientAllergy,
  PatientAllergySeverity,
  PatientCurrentMedication,
  PatientMedicalPassport,
  PatientPassportAllergy,
  PatientProblem,
  ResolvePatientProblemInput,
  StopPatientCurrentMedicationInput,
} from '../../types.js';
import { DatabaseError } from '../../errors.js';

type AllergyRow = Database['public']['Tables']['patient_allergies']['Row'];
type ProblemRow = Database['public']['Tables']['patient_problem_list']['Row'];
type MedicationRow = Database['public']['Tables']['patient_current_medications']['Row'];

type PassportRpcResult = {
  patientId?: string;
  allergies?: unknown[];
  activeProblems?: unknown[];
  currentMedications?: unknown[];
  counts?: { allergies?: number; activeProblems?: number; currentMedications?: number };
};

function optional(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function nullable(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' || value.trim().length === 0) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

export class PatientMedicalProfileRepository extends BaseRepository implements IPatientMedicalProfileRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'PatientMedicalProfileRepository');
  }

  async listActiveAllergies(patientId: string): Promise<PatientAllergy[]> {
    const { data, error } = await this.client
      .from('patient_allergies')
      .select('*')
      .eq('patient_id', patientId)
      .eq('is_active', true)
      .order('severity', { ascending: false })
      .order('recorded_at', { ascending: false });

    if (error) throw new DatabaseError('Failed to load patient allergies', new Error(error.message));
    return (data ?? []).map((row) => this.mapAllergy(row as AllergyRow));
  }

  async listAllergyHistory(patientId: string): Promise<PatientAllergy[]> {
    const { data, error } = await this.client
      .from('patient_allergies')
      .select('*')
      .eq('patient_id', patientId)
      .order('is_active', { ascending: false })
      .order('recorded_at', { ascending: false });

    if (error) throw new DatabaseError('Failed to load patient allergy history', new Error(error.message));
    return (data ?? []).map((row) => this.mapAllergy(row as AllergyRow));
  }

  async createAllergy(input: CreatePatientAllergyInput): Promise<PatientAllergy> {
    const { data, error } = await this.client
      .from('patient_allergies')
      .insert({
        patient_id: input.patientId,
        substance: input.substance,
        severity: input.severity ?? 'unknown',
        reaction: nullable(input.reaction),
        notes: nullable(input.notes),
        source: input.source,
        recorded_by: input.recordedBy,
      })
      .select('*')
      .single();

    if (error || !data) throw new DatabaseError('Failed to record allergy', error ? new Error(error.message) : undefined);
    return this.mapAllergy(data as AllergyRow);
  }

  async deactivateAllergy(input: DeactivateAllergyInput): Promise<PatientAllergy | null> {
    const { data, error } = await this.client
      .from('patient_allergies')
      .update({
        is_active: false,
        deactivated_at: new Date().toISOString(),
        deactivated_by: input.userId,
        deactivation_reason: nullable(input.reason),
      })
      .eq('id', input.allergyId)
      .select('*')
      .maybeSingle();

    if (error) throw new DatabaseError('Failed to deactivate allergy', new Error(error.message));
    return data ? this.mapAllergy(data as AllergyRow) : null;
  }

  async getMedicalPassport(patientId: string): Promise<PatientMedicalPassport> {
    const { data, error } = await this.client.rpc('get_patient_medical_passport', { p_patient_id: patientId });
    if (error) throw new DatabaseError('Failed to load patient medical passport', new Error(error.message));

    const payload = (data as PassportRpcResult | null) ?? {};
    const resolvedPatientId = payload.patientId ?? patientId;
    const allergies = Array.isArray(payload.allergies) ? payload.allergies.map((v) => this.mapPassportAllergy(v)) : [];
    const activeProblems = Array.isArray(payload.activeProblems)
      ? payload.activeProblems.map((v) => this.mapPassportProblem(v, resolvedPatientId))
      : [];
    const currentMedications = Array.isArray(payload.currentMedications)
      ? payload.currentMedications.map((v) => this.mapPassportMedication(v, resolvedPatientId))
      : [];

    return {
      patientId: resolvedPatientId,
      allergies,
      activeProblems,
      currentMedications,
      counts: {
        allergies: asNumber(payload.counts?.allergies) ?? allergies.length,
        activeProblems: asNumber(payload.counts?.activeProblems) ?? activeProblems.length,
        currentMedications: asNumber(payload.counts?.currentMedications) ?? currentMedications.length,
      },
    };
  }

  async listActiveProblems(patientId: string): Promise<PatientProblem[]> {
    const { data, error } = await this.client
      .from('patient_problem_list')
      .select('*')
      .eq('patient_id', patientId)
      .eq('is_active', true)
      .order('recorded_at', { ascending: false });

    if (error) throw new DatabaseError('Failed to load active problem list', new Error(error.message));
    return (data ?? []).map((row) => this.mapProblem(row as ProblemRow));
  }

  async addProblem(input: CreatePatientProblemInput): Promise<PatientProblem | null> {
    const { data, error } = await this.client
      .from('patient_problem_list')
      .insert({
        patient_id: input.patientId,
        clinic_id: input.clinicId ?? null,
        problem_name: input.problemName,
        icd10_code: nullable(input.icd10Code),
        notes: nullable(input.notes),
        onset_date: nullable(input.onsetDate),
        source: input.source,
        recorded_by: input.recordedBy,
      })
      .select('*')
      .maybeSingle();

    if (error) throw new DatabaseError('Failed to add patient problem', new Error(error.message));
    return data ? this.mapProblem(data as ProblemRow) : null;
  }

  async resolveProblem(input: ResolvePatientProblemInput): Promise<PatientProblem | null> {
    const { data, error } = await this.client
      .from('patient_problem_list')
      .update({
        is_active: false,
        resolved_at: new Date().toISOString(),
        resolved_by: input.resolvedBy,
        resolution_notes: nullable(input.resolutionNotes),
      })
      .eq('id', input.problemId)
      .eq('is_active', true)
      .select('*')
      .maybeSingle();

    if (error) throw new DatabaseError('Failed to resolve patient problem', new Error(error.message));
    return data ? this.mapProblem(data as ProblemRow) : null;
  }

  async listCurrentMedications(patientId: string): Promise<PatientCurrentMedication[]> {
    const { data, error } = await this.client
      .from('patient_current_medications')
      .select('*')
      .eq('patient_id', patientId)
      .eq('is_active', true)
      .order('recorded_at', { ascending: false });

    if (error) throw new DatabaseError('Failed to load current medications', new Error(error.message));
    return (data ?? []).map((row) => this.mapMedication(row as MedicationRow));
  }

  async addCurrentMedication(input: CreatePatientCurrentMedicationInput): Promise<PatientCurrentMedication | null> {
    const { data, error } = await this.client
      .from('patient_current_medications')
      .insert({
        patient_id: input.patientId,
        clinic_id: input.clinicId ?? null,
        medication_name: input.medicationName,
        dosage: nullable(input.dosage),
        route: nullable(input.route),
        frequency: nullable(input.frequency),
        instructions: nullable(input.instructions),
        started_on: nullable(input.startedOn),
        expected_end_on: nullable(input.expectedEndOn),
        source: input.source,
        recorded_by: input.recordedBy,
      })
      .select('*')
      .maybeSingle();

    if (error) throw new DatabaseError('Failed to add current medication', new Error(error.message));
    return data ? this.mapMedication(data as MedicationRow) : null;
  }

  async stopCurrentMedication(input: StopPatientCurrentMedicationInput): Promise<PatientCurrentMedication | null> {
    const { data, error } = await this.client
      .from('patient_current_medications')
      .update({
        is_active: false,
        stopped_at: new Date().toISOString(),
        stopped_by: input.stoppedBy,
        stop_reason: nullable(input.stopReason),
      })
      .eq('id', input.medicationId)
      .eq('is_active', true)
      .select('*')
      .maybeSingle();

    if (error) throw new DatabaseError('Failed to stop current medication', new Error(error.message));
    return data ? this.mapMedication(data as MedicationRow) : null;
  }

  // ---- mapping (adapter) ---------------------------------------------------

  private mapAllergy(row: AllergyRow): PatientAllergy {
    return {
      id: row.id,
      patientId: row.patient_id,
      substance: row.substance,
      severity: row.severity,
      reaction: optional(row.reaction),
      notes: optional(row.notes),
      source: row.source,
      recordedBy: optional(row.recorded_by),
      recordedAt: new Date(row.recorded_at),
      isActive: row.is_active,
      deactivatedAt: row.deactivated_at ? new Date(row.deactivated_at) : undefined,
      deactivationReason: optional(row.deactivation_reason),
    };
  }

  private mapProblem(row: ProblemRow): PatientProblem {
    return {
      id: row.id,
      patientId: row.patient_id,
      clinicId: row.clinic_id ?? undefined,
      problemName: row.problem_name,
      icd10Code: optional(row.icd10_code),
      notes: optional(row.notes),
      onsetDate: row.onset_date ?? undefined,
      source: row.source,
      recordedBy: row.recorded_by ?? undefined,
      recordedAt: new Date(row.recorded_at),
      isActive: row.is_active,
      resolvedAt: row.resolved_at ? new Date(row.resolved_at) : undefined,
      resolutionNotes: optional(row.resolution_notes),
    };
  }

  private mapMedication(row: MedicationRow): PatientCurrentMedication {
    return {
      id: row.id,
      patientId: row.patient_id,
      clinicId: row.clinic_id ?? undefined,
      medicationName: row.medication_name,
      dosage: optional(row.dosage),
      route: optional(row.route),
      frequency: optional(row.frequency),
      instructions: optional(row.instructions),
      startedOn: row.started_on ?? undefined,
      expectedEndOn: row.expected_end_on ?? undefined,
      source: row.source,
      recordedBy: row.recorded_by ?? undefined,
      recordedAt: new Date(row.recorded_at),
      isActive: row.is_active,
      stoppedAt: row.stopped_at ? new Date(row.stopped_at) : undefined,
      stopReason: optional(row.stop_reason),
    };
  }

  private mapPassportAllergy(value: unknown): PatientPassportAllergy {
    const row = asObject(value);
    const severityRaw = asString(row.severity) ?? 'unknown';
    const severity: PatientAllergySeverity =
      severityRaw === 'severe' || severityRaw === 'moderate' || severityRaw === 'mild' ? severityRaw : 'unknown';

    return {
      id: asString(row.id) ?? '',
      substance: asString(row.substance) ?? 'Unknown allergy',
      severity,
      reaction: asString(row.reaction),
      notes: asString(row.notes),
      recordedAt: asDate(row.recordedAt) ?? new Date(),
    };
  }

  private mapPassportProblem(value: unknown, patientId: string): PatientProblem {
    const row = asObject(value);
    return {
      id: asString(row.id) ?? '',
      patientId,
      clinicId: undefined,
      problemName: asString(row.problemName) ?? 'Unknown problem',
      icd10Code: asString(row.icd10Code),
      notes: asString(row.notes),
      onsetDate: asString(row.onsetDate),
      source: asString(row.source) === 'patient' ? 'patient' : 'clinician',
      recordedBy: undefined,
      recordedAt: asDate(row.recordedAt) ?? new Date(),
      isActive: true,
      resolvedAt: undefined,
      resolutionNotes: undefined,
    };
  }

  private mapPassportMedication(value: unknown, patientId: string): PatientCurrentMedication {
    const row = asObject(value);
    return {
      id: asString(row.id) ?? '',
      patientId,
      clinicId: undefined,
      medicationName: asString(row.medicationName) ?? 'Unknown medication',
      dosage: asString(row.dosage),
      route: asString(row.route),
      frequency: asString(row.frequency),
      instructions: asString(row.instructions),
      startedOn: asString(row.startedOn),
      expectedEndOn: asString(row.expectedEndOn),
      source: asString(row.source) === 'patient' ? 'patient' : 'clinician',
      recordedBy: undefined,
      recordedAt: asDate(row.recordedAt) ?? new Date(),
      isActive: true,
      stoppedAt: undefined,
      stopReason: undefined,
    };
  }
}
