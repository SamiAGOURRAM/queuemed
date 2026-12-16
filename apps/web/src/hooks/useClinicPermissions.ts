import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { coreContainer } from "@/services/core/coreContainer";
import type { Clinic, StaffProfile } from "@queuemed/core";
import { logger } from "@/services/shared/logging/Logger";
import {
  getRoleLabel,
  getRolePermissions,
  normalizeRoleKey,
  parseClinicRoleDefinitions,
  NO_PERMISSIONS,
  type ClinicPermissionKey,
  type ClinicRoleDefinition,
  type ClinicRolePermissions,
} from "@/lib/clinicRolePermissions";

// Deny-all baseline (SSOT in the role-permissions lib).
const EMPTY_PERMISSIONS: ClinicRolePermissions = NO_PERMISSIONS;

function readClinicSettings(settings: Clinic["settings"]): Record<string, unknown> {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    return {};
  }

  return settings as Record<string, unknown>;
}

export interface ClinicPermissionContext {
  loading: boolean;
  clinic: Clinic | null;
  clinicId: string | null;
  roleKey: string | null;
  roleLabel: string;
  joinedAt: string | null;
  isClinicOwnerAtClinic: boolean;
  staffProfile: StaffProfile | null;
  roleDefinitions: ClinicRoleDefinition[];
  permissions: ClinicRolePermissions;
  error: string | null;
  can: (permission: ClinicPermissionKey) => boolean;
  canAll: (permissions: ClinicPermissionKey[]) => boolean;
  refresh: () => void;
}

export function useClinicPermissions(): ClinicPermissionContext {
  const { user, loading: authLoading } = useAuth();

  const [loading, setLoading] = useState(true);
  const [clinic, setClinic] = useState<Clinic | null>(null);
  const [staffProfile, setStaffProfile] = useState<StaffProfile | null>(null);
  const [roleDefinitions, setRoleDefinitions] = useState<ClinicRoleDefinition[]>([]);
  const [permissions, setPermissions] = useState<ClinicRolePermissions>(EMPTY_PERMISSIONS);
  const [roleKey, setRoleKey] = useState<string | null>(null);
  const [roleLabel, setRoleLabel] = useState("Staff");
  const [joinedAt, setJoinedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);

  const refresh = useCallback(() => {
    setRefreshVersion((value) => value + 1);
  }, []);

  const resolveAccess = useCallback(async () => {
    if (authLoading) {
      return;
    }

    if (!user?.id) {
      setClinic(null);
      setStaffProfile(null);
      setRoleDefinitions([]);
      setPermissions(EMPTY_PERMISSIONS);
      setRoleKey(null);
      setRoleLabel("Staff");
      setJoinedAt(null);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const [ownerClinics, activeStaff] = await Promise.all([
        coreContainer.clinic.getClinicsByOwner(user.id),
        coreContainer.staff.getActiveStaffByUser(user.id),
      ]);

      let activeClinic: Clinic | null = ownerClinics[0] ?? null;
      if (!activeClinic && activeStaff?.clinicId) {
        try {
          activeClinic = await coreContainer.clinic.getClinic(activeStaff.clinicId);
        } catch {
          activeClinic = null;
        }
      }

      if (!activeClinic) {
        setClinic(null);
        setStaffProfile(activeStaff);
        setRoleDefinitions([]);
        setPermissions(EMPTY_PERMISSIONS);
        setRoleKey(null);
        setRoleLabel("Staff");
        setJoinedAt(null);
        setLoading(false);
        return;
      }

      const clinicSettings = readClinicSettings(activeClinic.settings);
      const parsedRoleDefinitions = parseClinicRoleDefinitions(clinicSettings);
      const isClinicOwnerAtClinic = activeClinic.ownerId === user.id;
      // No silent default: a staff member's role is NOT NULL at the data layer,
      // so an empty/unresolved role is a discrepancy — resolve it honestly and
      // let getRolePermissions fail closed (deny) rather than assume "staff".
      const resolvedRoleKey = isClinicOwnerAtClinic
        ? "clinic_owner"
        : normalizeRoleKey(activeStaff?.role ?? "");
      const resolvedPermissions = getRolePermissions(
        resolvedRoleKey,
        parsedRoleDefinitions,
        isClinicOwnerAtClinic
      );

      // Surface a bad-data discrepancy loudly: a non-owner member whose role
      // resolves to no known definition gets zero permissions (fail closed) and
      // an error, so it's caught early instead of silently granting access.
      if (!isClinicOwnerAtClinic) {
        const roleIsKnown = parsedRoleDefinitions.some((def) => def.key === resolvedRoleKey);
        if (!roleIsKnown) {
          logger.error(
            "Clinic member has an unrecognized or missing role; denying permissions",
            new Error("Unresolved clinic role"),
            { userId: user.id, clinicId: activeClinic.id, role: activeStaff?.role ?? null }
          );
          setError("Your clinic role could not be resolved. Contact your clinic administrator.");
        }
      }

      let resolvedJoinedAt = activeStaff?.createdAt
        ? new Date(activeStaff.createdAt).toISOString()
        : null;
      if (!resolvedJoinedAt) {
        const membershipJoinedAt = await coreContainer.clinic.getMembershipJoinedAt(
          user.id,
          activeClinic.id
        );
        resolvedJoinedAt = membershipJoinedAt || activeClinic.createdAt;
      }

      setClinic(activeClinic);
      setStaffProfile(activeStaff);
      setRoleDefinitions(parsedRoleDefinitions);
      setPermissions(resolvedPermissions);
      setRoleKey(resolvedRoleKey);
      setRoleLabel(getRoleLabel(resolvedRoleKey, parsedRoleDefinitions));
      setJoinedAt(resolvedJoinedAt);
    } catch (resolveError) {
      logger.error(
        "Failed to resolve clinic permissions",
        resolveError instanceof Error ? resolveError : new Error(String(resolveError)),
        { userId: user.id }
      );

      setClinic(null);
      setStaffProfile(null);
      setRoleDefinitions([]);
      setPermissions(EMPTY_PERMISSIONS);
      setRoleKey(null);
      setRoleLabel("Staff");
      setJoinedAt(null);
      setError(resolveError instanceof Error ? resolveError.message : "Failed to load clinic permissions");
    } finally {
      setLoading(false);
    }
  }, [authLoading, user]);

  useEffect(() => {
    resolveAccess();
  }, [refreshVersion, resolveAccess]);

  const can = useCallback(
    (permission: ClinicPermissionKey) => {
      if (roleKey === "clinic_owner") {
        return true;
      }
      return permissions[permission] === true;
    },
    [permissions, roleKey]
  );

  const canAll = useCallback(
    (requiredPermissions: ClinicPermissionKey[]) => {
      if (roleKey === "clinic_owner") {
        return true;
      }
      return requiredPermissions.every((permission) => permissions[permission] === true);
    },
    [permissions, roleKey]
  );

  const isClinicOwnerAtClinic = useMemo(() => roleKey === "clinic_owner", [roleKey]);

  return {
    loading,
    clinic,
    clinicId: clinic?.id || null,
    roleKey,
    roleLabel,
    joinedAt,
    isClinicOwnerAtClinic,
    staffProfile,
    roleDefinitions,
    permissions,
    error,
    can,
    canAll,
    refresh,
  };
}
