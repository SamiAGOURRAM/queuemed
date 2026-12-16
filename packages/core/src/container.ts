/**
 * Service Container - Dependency Injection Container
 * 
 * This is the central place where all dependencies are wired together.
 * Apps create a container with their specific implementations of ports.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './types.js';
import { ILogger, ConsoleLogger } from './ports/logger.js';
import { IEventBus, InMemoryEventBus } from './ports/eventBus.js';
import { INotifier, NoOpNotifier } from './ports/notifier.js';
import { IRecipientResolver } from './ports/recipientResolver.js';
import { NotificationDecisionEngine } from './services/notification/NotificationDecisionEngine.js';
import { NotificationReactor } from './services/notification/NotificationReactor.js';

// Import services
import { BookingService } from './services/booking/BookingService.js';
import { BookingRepository } from './repositories/booking/BookingRepository.js';
import { QueueService } from './services/queue/QueueService.js';
import { QueueRepository } from './repositories/queue/QueueRepository.js';
import { WaitlistService } from './services/queue/WaitlistService.js';
import { WaitlistRepository } from './repositories/waitlist/WaitlistRepository.js';
import { GapManagerService } from './services/queue/GapManagerService.js';
import { ClinicService } from './services/clinic/ClinicService.js';
import { ClinicRepository } from './repositories/clinic/ClinicRepository.js';
import { PatientService } from './services/patient/PatientService.js';
import { PatientRepository } from './repositories/patient/PatientRepository.js';
import { FavoriteService } from './services/favorite/FavoriteService.js';
import { FavoriteRepository } from './repositories/favorite/FavoriteRepository.js';
import { RatingService } from './services/rating/RatingService.js';
import { RatingRepository } from './repositories/rating/RatingRepository.js';
import { InvitationService } from './services/invitation/InvitationService.js';
import { InvitationRepository } from './repositories/invitation/InvitationRepository.js';
import { ReferralService } from './services/referral/ReferralService.js';
import { ReferralRepository } from './repositories/referral/ReferralRepository.js';
import { StaffService } from './services/staff/StaffService.js';
import { StaffRepository } from './repositories/staff/StaffRepository.js';
import { AnalyticsService } from './services/analytics/AnalyticsService.js';
import { AnalyticsRepository } from './repositories/analytics/AnalyticsRepository.js';
import { AdminService } from './services/admin/AdminService.js';
import { AdminRepository } from './repositories/admin/AdminRepository.js';
import { IdentityService } from './services/identity/IdentityService.js';
import { IdentityRepository } from './repositories/identity/IdentityRepository.js';
import { ProfileService } from './services/profile/ProfileService.js';
import { ProfileRepository } from './repositories/profile/ProfileRepository.js';
import { AuditService } from './services/audit/AuditService.js';
import { AuditRepository } from './repositories/audit/AuditRepository.js';
import { DayClosureService } from './services/dayClosure/DayClosureService.js';
import { DayClosureRepository } from './repositories/dayClosure/DayClosureRepository.js';
import { WaitTimeEstimationService } from './services/ml/WaitTimeEstimationService.js';
import { DisruptionDetector } from './services/ml/DisruptionDetector.js';
import { WaitTimeRepository } from './repositories/waitTime/WaitTimeRepository.js';
import { MlApiClient } from './repositories/ml/MlApiClient.js';
import { PatientMedicalProfileService } from './services/medicalRecords/PatientMedicalProfileService.js';
import { PatientMedicalProfileRepository } from './repositories/medicalRecords/PatientMedicalProfileRepository.js';
import { MedicalRecordSharingService } from './services/medicalRecords/MedicalRecordSharingService.js';
import { MedicalRecordSharingRepository } from './repositories/medicalRecords/MedicalRecordSharingRepository.js';
import { MedicalRecordWriteService } from './services/medicalRecords/MedicalRecordWriteService.js';
import { MedicalRecordWriteRepository } from './repositories/medicalRecords/MedicalRecordWriteRepository.js';
import { MedicalTemplateService } from './services/medicalRecords/MedicalTemplateService.js';
import { MedicalTemplateRepository } from './repositories/medicalRecords/MedicalTemplateRepository.js';
import { ProcedureReportService } from './services/medicalRecords/ProcedureReportService.js';
import { ProcedureReportRepository } from './repositories/medicalRecords/ProcedureReportRepository.js';
import { ReportImageRepository } from './repositories/medicalRecords/ReportImageRepository.js';

/**
 * Container configuration
 */
export interface ContainerConfig {
  /**
   * Supabase client instance
   */
  supabaseClient: SupabaseClient<Database>;
  
  /**
   * Optional custom logger
   */
  logger?: ILogger;
  
  /**
   * Optional custom event bus
   */
  eventBus?: IEventBus;

  /**
   * Optional notifier (messaging adapter). Defaults to a no-op so core runs
   * with no provider; apps inject a real implementation (e.g. the web
   * NotificationService) to actually deliver SMS/WhatsApp/email/push.
   */
  notifier?: INotifier;

  /**
   * Optional recipient resolver (contact-channel lookup adapter). When
   * provided, the container wires the NotificationReactor onto the event bus so
   * queue domain events produce patient notifications for BOTH the UI and the
   * AI agent. Omitted (e.g. MCP/tests) ⇒ no reactor, no behavior change.
   */
  recipientResolver?: IRecipientResolver;
}

/**
 * Service container holding all services
 */
export interface ServiceContainer {
  // Ports (dependencies)
  readonly logger: ILogger;
  readonly eventBus: IEventBus;
  readonly notifier: INotifier;

  // Services
  readonly booking: BookingService;
  readonly queue: QueueService;
  readonly waitlist: WaitlistService;
  readonly gapManager: GapManagerService;
  readonly clinic: ClinicService;
  readonly patient: PatientService;
  readonly favorite: FavoriteService;
  readonly rating: RatingService;
  readonly invitation: InvitationService;
  readonly referral: ReferralService;
  readonly staff: StaffService;
  readonly analytics: AnalyticsService;
  readonly admin: AdminService;
  readonly identity: IdentityService;
  readonly profile: ProfileService;
  readonly audit: AuditService;
  readonly dayClosure: DayClosureService;
  readonly waitTimeEstimation: WaitTimeEstimationService;
  readonly disruptionDetector: DisruptionDetector;
  readonly patientMedicalProfile: PatientMedicalProfileService;
  readonly medicalRecordSharing: MedicalRecordSharingService;
  readonly medicalRecordWrite: MedicalRecordWriteService;
  readonly medicalTemplate: MedicalTemplateService;
  readonly procedureReport: ProcedureReportService;

  /**
   * Present only when a `recipientResolver` was supplied. Dispatches queue
   * domain events → patient notifications via the INotifier port. Exposed for
   * introspection/tests; it self-registers on the event bus at creation.
   */
  readonly notificationReactor?: NotificationReactor;
}

/**
 * Create a fully configured service container
 * 
 * @example
 * // In web app (React)
 * import { createClient } from '@supabase/supabase-js';
 * import { createServiceContainer } from '@queuemed/core';
 * 
 * const supabase = createClient(url, key);
 * const services = createServiceContainer({ supabaseClient: supabase });
 * 
 * // Use services
 * const slots = await services.booking.getAvailableSlotsForMode(clinicId, date);
 * 
 * @example
 * // In MCP server (Node.js)
 * import { createClient } from '@supabase/supabase-js';
 * import { createServiceContainer } from '@queuemed/core';
 * 
 * const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_KEY!);
 * const services = createServiceContainer({ supabaseClient: supabase });
 * 
 * // Use same services!
 * const slots = await services.booking.getAvailableSlotsForMode(clinicId, date);
 */
export function createServiceContainer(config: ContainerConfig): ServiceContainer {
  // Use provided or default implementations
  const logger = config.logger ?? new ConsoleLogger();
  const eventBus = config.eventBus ?? new InMemoryEventBus();
  const notifier = config.notifier ?? new NoOpNotifier();

  // Create repositories (Supabase adapters implementing the repository ports)
  const bookingRepository = new BookingRepository(config.supabaseClient, logger);
  const queueRepository = new QueueRepository(config.supabaseClient, logger);
  const waitlistRepository = new WaitlistRepository(config.supabaseClient, logger);
  const clinicRepository = new ClinicRepository(config.supabaseClient, logger);
  const patientRepository = new PatientRepository(config.supabaseClient, logger);
  const favoriteRepository = new FavoriteRepository(config.supabaseClient, logger);
  const ratingRepository = new RatingRepository(config.supabaseClient, logger);
  const invitationRepository = new InvitationRepository(config.supabaseClient, logger);
  const referralRepository = new ReferralRepository(config.supabaseClient, logger);
  const staffRepository = new StaffRepository(config.supabaseClient, logger);
  const analyticsRepository = new AnalyticsRepository(config.supabaseClient, logger);
  const adminRepository = new AdminRepository(config.supabaseClient, logger);
  const identityRepository = new IdentityRepository(config.supabaseClient, logger);
  const profileRepository = new ProfileRepository(config.supabaseClient, logger);
  const auditRepository = new AuditRepository(config.supabaseClient, logger);
  const dayClosureRepository = new DayClosureRepository(config.supabaseClient, logger);
  const waitTimeRepository = new WaitTimeRepository(config.supabaseClient, logger);
  const mlApiClient = new MlApiClient(config.supabaseClient, logger);
  const patientMedicalProfileRepository = new PatientMedicalProfileRepository(config.supabaseClient, logger);
  const medicalRecordSharingRepository = new MedicalRecordSharingRepository(config.supabaseClient, logger);
  const medicalRecordWriteRepository = new MedicalRecordWriteRepository(config.supabaseClient, logger);
  const medicalTemplateRepository = new MedicalTemplateRepository(config.supabaseClient, logger);
  const procedureReportRepository = new ProcedureReportRepository(config.supabaseClient, logger);
  const reportImageRepository = new ReportImageRepository(config.supabaseClient, logger);

  // Create services
  const bookingService = new BookingService(bookingRepository, eventBus, logger);
  const queueService = new QueueService(queueRepository, eventBus, logger);
  const waitlistService = new WaitlistService(waitlistRepository, queueService, logger);
  const gapManagerService = new GapManagerService(queueRepository, waitlistService, logger);
  const clinicService = new ClinicService(clinicRepository, logger);
  const patientService = new PatientService(patientRepository, logger);
  const favoriteService = new FavoriteService(favoriteRepository, logger);
  const ratingService = new RatingService(ratingRepository, logger);
  const invitationService = new InvitationService(invitationRepository, logger);
  const referralService = new ReferralService(referralRepository, logger);
  const staffService = new StaffService(staffRepository, logger);
  const analyticsService = new AnalyticsService(analyticsRepository, logger);
  const adminService = new AdminService(adminRepository, logger);
  const identityService = new IdentityService(identityRepository, logger);
  const profileService = new ProfileService(profileRepository, logger);
  const auditService = new AuditService(auditRepository, logger);
  const dayClosureService = new DayClosureService(dayClosureRepository, logger);
  const waitTimeEstimationService = new WaitTimeEstimationService(
    queueService, staffService, waitTimeRepository, mlApiClient, logger
  );
  const disruptionDetector = new DisruptionDetector(queueService, logger);
  const patientMedicalProfileService = new PatientMedicalProfileService(patientMedicalProfileRepository, logger);
  const medicalRecordSharingService = new MedicalRecordSharingService(medicalRecordSharingRepository, logger);
  const medicalRecordWriteService = new MedicalRecordWriteService(medicalRecordWriteRepository, logger);
  const medicalTemplateService = new MedicalTemplateService(medicalTemplateRepository, logger);
  const procedureReportService = new ProcedureReportService(procedureReportRepository, reportImageRepository, logger);

  // Notification reactor: only wired when the app supplies a recipient resolver
  // (the contact-lookup adapter). It subscribes the decision engine to the
  // event bus so queue events → patient notifications, identically for the UI
  // and the AI agent. Without a resolver, core stays notification-silent.
  let notificationReactor: NotificationReactor | undefined;
  if (config.recipientResolver) {
    notificationReactor = new NotificationReactor(
      new NotificationDecisionEngine(),
      config.recipientResolver,
      notifier,
      logger,
    );
    notificationReactor.register(eventBus);
  }

  return {
    logger,
    eventBus,
    notifier,
    booking: bookingService,
    queue: queueService,
    waitlist: waitlistService,
    gapManager: gapManagerService,
    clinic: clinicService,
    patient: patientService,
    favorite: favoriteService,
    rating: ratingService,
    invitation: invitationService,
    referral: referralService,
    staff: staffService,
    analytics: analyticsService,
    admin: adminService,
    identity: identityService,
    profile: profileService,
    audit: auditService,
    dayClosure: dayClosureService,
    waitTimeEstimation: waitTimeEstimationService,
    disruptionDetector,
    patientMedicalProfile: patientMedicalProfileService,
    medicalRecordSharing: medicalRecordSharingService,
    medicalRecordWrite: medicalRecordWriteService,
    medicalTemplate: medicalTemplateService,
    procedureReport: procedureReportService,
    notificationReactor,
  };
}

