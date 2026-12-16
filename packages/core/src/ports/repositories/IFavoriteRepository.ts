/**
 * Favorite Repository Port
 *
 * Contract for patient↔clinic favorite data access. Implementations: the
 * Supabase adapter (FavoriteRepository); any other backend can be swapped by
 * implementing this interface.
 */

export interface IFavoriteRepository {
  /** Whether the patient has favorited the clinic. Throws on query error. */
  isFavorited(clinicId: string, patientId: string): Promise<boolean>;

  /** Clinic ids the patient has favorited (most-recent first). */
  getUserFavorites(patientId: string): Promise<string[]>;

  /** Add a favorite (idempotent at the call site via isFavorited check). */
  addFavorite(clinicId: string, patientId: string): Promise<void>;

  /** Remove a favorite. */
  removeFavorite(clinicId: string, patientId: string): Promise<void>;

  /** Aggregate favorite count for a clinic (from the stats view). */
  getClinicFavoriteCount(clinicId: string): Promise<number>;
}
