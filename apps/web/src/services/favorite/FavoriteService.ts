/**
 * Favorite Service — thin web facade over @queuemed/core.
 *
 * All favorite domain logic + data access live in `@queuemed/core`
 * (`FavoriteService` + `IFavoriteRepository`), the SSOT shared with any other
 * consumer. This class only delegates so existing UI imports keep working.
 */
import { coreContainer } from '../core/coreContainer';

const coreFavorite = coreContainer.favorite;

export class FavoriteService {
  isFavorited(clinicId: string, userId: string): Promise<boolean> {
    return coreFavorite.isFavorited(clinicId, userId);
  }

  getUserFavorites(userId: string): Promise<string[]> {
    return coreFavorite.getUserFavorites(userId);
  }

  toggleFavorite(clinicId: string, userId: string): Promise<boolean> {
    return coreFavorite.toggleFavorite(clinicId, userId);
  }

  addFavorite(clinicId: string, userId: string): Promise<void> {
    return coreFavorite.addFavorite(clinicId, userId);
  }

  removeFavorite(clinicId: string, userId: string): Promise<void> {
    return coreFavorite.removeFavorite(clinicId, userId);
  }

  getClinicFavoriteCount(clinicId: string): Promise<number> {
    return coreFavorite.getClinicFavoriteCount(clinicId);
  }
}

export const favoriteService = new FavoriteService();
