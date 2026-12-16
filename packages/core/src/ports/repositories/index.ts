/**
 * Repository Ports — contracts for data access.
 * 
 * These are the true hexagonal-architecture ports. Each interface captures
 * the public methods of the corresponding domain repository, enabling any
 * database backend (Supabase, MySQL, raw PostgreSQL, etc.) to be swapped in
 * by writing a new adapter that implements the interface.
 */

export type { IBookingRepository, ClinicDetails } from './IBookingRepository.js';
export type { IQueueRepository } from './IQueueRepository.js';
export type { IClinicRepository, ClinicSearchParams } from './IClinicRepository.js';
export type { IPatientRepository } from './IPatientRepository.js';
export type { IFavoriteRepository } from './IFavoriteRepository.js';
export type {
  IRatingRepository,
  ClinicRatingRow,
  ClinicRatingStatsRow,
  GetClinicRatingsOptions,
} from './IRatingRepository.js';
export type { IInvitationRepository } from './IInvitationRepository.js';
export type { IReferralRepository } from './IReferralRepository.js';
export type { IStaffRepository, UpdateStaffData } from './IStaffRepository.js';
export type { IAnalyticsRepository } from './IAnalyticsRepository.js';
export type { IAdminRepository } from './IAdminRepository.js';
export type { IIdentityRepository } from './IIdentityRepository.js';
export type { IProfileRepository } from './IProfileRepository.js';
export type { IAuditRepository } from './IAuditRepository.js';
export type { IDayClosureRepository } from './IDayClosureRepository.js';
export type { IWaitTimeRepository } from './IWaitTimeRepository.js';
export type { IPatientMedicalProfileRepository } from './IPatientMedicalProfileRepository.js';
export type { IMedicalRecordSharingRepository } from './IMedicalRecordSharingRepository.js';
export type { IMedicalRecordWriteRepository } from './IMedicalRecordWriteRepository.js';
export type { IMedicalTemplateRepository } from './IMedicalTemplateRepository.js';
export type { IProcedureReportRepository } from './IProcedureReportRepository.js';
export type { IReportImageRepository } from './IReportImageRepository.js';
