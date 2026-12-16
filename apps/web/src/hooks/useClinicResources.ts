import { useCallback, useEffect, useState } from "react";
import type { ClinicResourceAvailability } from "@/services/queue";
import { coreContainer } from "@/services/core/coreContainer";
import { logger } from "@/services/shared/logging/Logger";

export function useClinicResources(clinicId?: string) {
  const [resources, setResources] = useState<ClinicResourceAvailability[]>([]);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!clinicId) {
      setResources([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const data = await coreContainer.queue.getAvailableClinicResources(clinicId);
      setResources(data);
    } catch (error) {
      logger.error("Failed to load clinic resources", error as Error, { clinicId });
      setResources([]);
    } finally {
      setLoading(false);
    }
  }, [clinicId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { resources, loading, refresh };
}
