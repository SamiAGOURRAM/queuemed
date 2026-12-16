/**
 * Favorite Repository - Supabase adapter for patient↔clinic favorites.
 */

import { BaseRepository } from '../base/BaseRepository.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../types.js';
import type { ILogger } from '../../ports/logger.js';
import type { IFavoriteRepository } from '../../ports/repositories/IFavoriteRepository.js';
import { DatabaseError } from '../../errors.js';

export class FavoriteRepository extends BaseRepository implements IFavoriteRepository {
  constructor(client: SupabaseClient<Database>, logger: ILogger) {
    super(client, logger, 'FavoriteRepository');
  }

  async isFavorited(clinicId: string, patientId: string): Promise<boolean> {
    const { data, error } = await this.client
      .from('patient_favorites')
      .select('id')
      .eq('clinic_id', clinicId)
      .eq('patient_id', patientId)
      .maybeSingle();

    if (error) {
      this.logError('Failed to check if favorited', new Error(error.message), { clinicId, patientId });
      throw new DatabaseError('Failed to check favorite', new Error(error.message));
    }
    return !!data;
  }

  async getUserFavorites(patientId: string): Promise<string[]> {
    const { data, error } = await this.client
      .from('patient_favorites')
      .select('clinic_id')
      .eq('patient_id', patientId)
      .order('created_at', { ascending: false });

    if (error) {
      this.logError('Failed to get user favorites', new Error(error.message), { patientId });
      throw new DatabaseError('Failed to get user favorites', new Error(error.message));
    }
    return (data ?? []).map((f) => f.clinic_id);
  }

  async addFavorite(clinicId: string, patientId: string): Promise<void> {
    const { error } = await this.client
      .from('patient_favorites')
      .insert({ clinic_id: clinicId, patient_id: patientId });

    if (error) {
      this.logError('Failed to add favorite', new Error(error.message), { clinicId, patientId });
      throw new DatabaseError('Failed to add favorite', new Error(error.message));
    }
    this.logInfo('Favorite added', { clinicId, patientId });
  }

  async removeFavorite(clinicId: string, patientId: string): Promise<void> {
    const { error } = await this.client
      .from('patient_favorites')
      .delete()
      .eq('clinic_id', clinicId)
      .eq('patient_id', patientId);

    if (error) {
      this.logError('Failed to remove favorite', new Error(error.message), { clinicId, patientId });
      throw new DatabaseError('Failed to remove favorite', new Error(error.message));
    }
    this.logInfo('Favorite removed', { clinicId, patientId });
  }

  async getClinicFavoriteCount(clinicId: string): Promise<number> {
    const { data, error } = await this.client
      .from('clinic_favorite_stats')
      .select('total_favorites')
      .eq('clinic_id', clinicId)
      .maybeSingle();

    if (error) {
      this.logError('Failed to get favorite count', new Error(error.message), { clinicId });
      throw new DatabaseError('Failed to get favorite count', new Error(error.message));
    }
    return data?.total_favorites ?? 0;
  }
}
