/**
 * Favorite Service - patient↔clinic favorite business logic (SSOT).
 *
 * Shared by the web UI and (future) the agent. The only real domain rule is
 * `toggleFavorite`; lookups defensively treat a query failure as
 * "not favorited" / "zero" (preserving the prior web behavior) so a favorites
 * widget never hard-fails the page.
 */

import type { IFavoriteRepository } from '../../ports/repositories/IFavoriteRepository.js';
import type { ILogger } from '../../ports/logger.js';
import { BaseService } from '../BaseService.js';

export class FavoriteService extends BaseService {
  constructor(
    private readonly repository: IFavoriteRepository,
    logger: ILogger
  ) {
    super(logger);
  }

  /** Whether the clinic is favorited. Returns false (not throw) on lookup error. */
  async isFavorited(clinicId: string, patientId: string): Promise<boolean> {
    try {
      return await this.repository.isFavorited(clinicId, patientId);
    } catch (error) {
      this.logger.error('Failed to check if favorited', error as Error, { clinicId, patientId });
      return false;
    }
  }

  /** Clinic ids the patient favorited (most-recent first). Throws on error. */
  async getUserFavorites(patientId: string): Promise<string[]> {
    return this.executeWithLogging('getUserFavorites', {
      service: 'FavoriteService',
      userId: patientId,
    }, () => this.repository.getUserFavorites(patientId));
  }

  /** Toggle a favorite; returns the new favorited state. */
  async toggleFavorite(clinicId: string, patientId: string): Promise<boolean> {
    return this.executeWithLogging('toggleFavorite', {
      service: 'FavoriteService',
      useCase: 'favorite::toggle',
      userId: patientId,
    }, async () => {
      const isFav = await this.repository.isFavorited(clinicId, patientId);
      if (isFav) {
        await this.repository.removeFavorite(clinicId, patientId);
        return false;
      }
      await this.repository.addFavorite(clinicId, patientId);
      return true;
    });
  }

  /** Add a favorite. */
  async addFavorite(clinicId: string, patientId: string): Promise<void> {
    return this.executeWithLogging('addFavorite', {
      service: 'FavoriteService',
      userId: patientId,
    }, () => this.repository.addFavorite(clinicId, patientId));
  }

  /** Remove a favorite. */
  async removeFavorite(clinicId: string, patientId: string): Promise<void> {
    return this.executeWithLogging('removeFavorite', {
      service: 'FavoriteService',
      userId: patientId,
    }, () => this.repository.removeFavorite(clinicId, patientId));
  }

  /** Clinic favorite count. Returns 0 (not throw) on lookup error. */
  async getClinicFavoriteCount(clinicId: string): Promise<number> {
    try {
      return await this.repository.getClinicFavoriteCount(clinicId);
    } catch (error) {
      this.logger.error('Failed to get favorite count', error as Error, { clinicId });
      return 0;
    }
  }
}
