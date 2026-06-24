import { useEffect, useState, useCallback } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/hooks/useAuth";
import { useClinicPermissions } from "@/hooks/useClinicPermissions";
import { supabase } from "@/integrations/supabase/client";
import { clinicService } from "@/services/clinic";
import { staffService, type StaffProfile } from "@/services/staff";
import {
  QueueMode,
  queueService,
  previewQueueModeTransition,
  type QueueModePreviewResult,
} from "@/services/queue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Save,
  Clock,
  Building2,
  ListOrdered,
  CalendarClock,
  CreditCard,
  Plus,
  Trash2,
  Users,
  Timer,
  Shield,
  Stethoscope,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { normalizeRoleKey, type ClinicRoleDefinition } from "@/lib/clinicRolePermissions";
import type { Database } from "@/integrations/supabase/types";

interface WorkingDayConfig {
  available?: boolean;
  closed?: boolean;
  open?: string;
  close?: string;
  slots?: Array<{ start: string; end: string }>;
}

interface WorkingHours {
  [day: string]: WorkingDayConfig;
}

interface AppointmentType {
  name: string;
  duration: number;
  label: string;
  price?: number;
}

interface DailyQueueModes {
  monday: QueueMode;
  tuesday: QueueMode;
  wednesday: QueueMode;
  thursday: QueueMode;
  friday: QueueMode;
  saturday: QueueMode;
  sunday: QueueMode;
}

interface PaymentMethods {
  cash: boolean;
  card: boolean;
  insurance: boolean;
  online: boolean;
}

type ClinicRow = Database["public"]["Tables"]["clinics"]["Row"];
type ClinicResourceRow = Database["public"]["Tables"]["clinic_resources"]["Row"];
type ProfileNameRow = Pick<Database["public"]["Tables"]["profiles"]["Row"], "id" | "full_name">;

interface NewClinicResource {
  name: string;
  resource_type: string;
  capacity: number;
  notes: string;
}

interface ClinicSettingsShape {
  working_hours?: WorkingHours;
  allow_walk_ins?: boolean;
  average_appointment_duration?: number;
  buffer_time?: number;
  max_queue_size?: number;
  payment_methods?: PaymentMethods;
  appointment_types?: AppointmentType[];
  daily_queue_modes?: DailyQueueModes;
}

const DAY_KEYS: Array<keyof DailyQueueModes> = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
];

const DEFAULT_DAILY_QUEUE_MODES: DailyQueueModes = {
  monday: QueueMode.FLUID,
  tuesday: QueueMode.FLUID,
  wednesday: QueueMode.FLUID,
  thursday: QueueMode.FLUID,
  friday: QueueMode.FLUID,
  saturday: QueueMode.SLOTTED,
  sunday: QueueMode.SLOTTED,
};

const DEFAULT_APPOINTMENT_TYPE: AppointmentType = {
  name: "consultation",
  label: "Consultation",
  duration: 15,
};

function isSupportedQueueMode(mode: unknown): mode is QueueMode {
  return mode === QueueMode.FLUID || mode === QueueMode.SLOTTED || mode === QueueMode.HYBRID;
}

function getDayKeyFromDate(date: Date): keyof DailyQueueModes {
  const dayIndex = date.getDay();
  const orderedDays: Array<keyof DailyQueueModes> = [
    "sunday",
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
  ];

  return orderedDays[dayIndex] || "monday";
}

function toLocalDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseWorkingHoursOverride(value: unknown): WorkingHours | undefined {
  if (!isObjectRecord(value)) {
    return undefined;
  }

  return value as WorkingHours;
}

function parseAppointmentTypesOverride(value: unknown): AppointmentType[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const parsed = value
    .filter((entry): entry is Record<string, unknown> => isObjectRecord(entry))
    .filter((entry) => typeof entry.name === "string" && typeof entry.duration === "number")
    .map((entry) => ({
      name: entry.name as string,
      label: typeof entry.label === "string" ? entry.label : (entry.name as string),
      duration: entry.duration as number,
      price: typeof entry.price === "number" ? entry.price : undefined,
    }));

  return parsed.length > 0 ? parsed : undefined;
}

function parseDailyQueueModesOverride(value: unknown): Partial<DailyQueueModes> | undefined {
  if (!isObjectRecord(value)) {
    return undefined;
  }

  const parsed = DAY_KEYS.reduce<Partial<DailyQueueModes>>((acc, dayKey) => {
    const mode = value[dayKey];
    if (isSupportedQueueMode(mode)) {
      acc[dayKey] = mode;
    }
    return acc;
  }, {});

  return Object.keys(parsed).length > 0 ? parsed : undefined;
}

function cloneAppointmentTypes(types: AppointmentType[]): AppointmentType[] {
  return types.map((type) => ({ ...type }));
}

const parseClinicSettings = (settings: ClinicRow["settings"] | null): ClinicSettingsShape => {
  if (!settings || typeof settings !== "object") {
    return {};
  }
  return settings as ClinicSettingsShape;
};

const parseQueueMode = (mode: unknown): QueueMode => {
  if (isSupportedQueueMode(mode)) {
    return mode;
  }
  throw new Error(`Unsupported queue mode in clinic settings: ${String(mode)}`);
};

function isProviderRole(roleKey: string, roleDefinitions: ClinicRoleDefinition[]): boolean {
  const normalizedRoleKey = normalizeRoleKey(roleKey || "staff");
  if (normalizedRoleKey === "doctor") {
    return true;
  }

  const role = roleDefinitions.find((roleDefinition) => roleDefinition.key === normalizedRoleKey);
  return role?.baseRole === "doctor";
}

export default function ClinicSettings() {
  const { t } = useTranslation();
  const { user, loading } = useAuth();
  const {
    clinic: scopedClinic,
    loading: accessLoading,
    can,
    staffProfile: scopedStaffProfile,
    roleDefinitions = [],
  } = useClinicPermissions();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const activeTab = searchParams.get("tab") || "basic";

  const canViewSettings = can("view_clinic_settings") || can("manage_clinic_settings");
  const canManageSettings = can("manage_clinic_settings");
  
  const [clinic, setClinic] = useState<ClinicRow | null>(null);
  const [saving, setSaving] = useState(false);

  // Basic Info State
  const [name, setName] = useState("");
  const [nameAr, setNameAr] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("");

  // Settings State
  const [workingHours, setWorkingHours] = useState<WorkingHours>({});
  const [allowWalkIns, setAllowWalkIns] = useState(true);
  const [avgDuration, setAvgDuration] = useState(15);
  const [bufferTime, setBufferTime] = useState(5);
  const [maxQueueSize, setMaxQueueSize] = useState(50);

  const [appointmentTypes, setAppointmentTypes] = useState<AppointmentType[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethods>({
    cash: false,
    card: false,
    insurance: false,
    online: false,
  });

  const [dailyQueueModes, setDailyQueueModes] = useState<DailyQueueModes>({ ...DEFAULT_DAILY_QUEUE_MODES });
  const [previewTargetMode, setPreviewTargetMode] = useState<QueueMode>(QueueMode.SLOTTED);
  const [queueModePreview, setQueueModePreview] = useState<QueueModePreviewResult | null>(null);
  const [queueModePreviewLoading, setQueueModePreviewLoading] = useState(false);

  const [resources, setResources] = useState<ClinicResourceRow[]>([]);
  const [resourcesLoading, setResourcesLoading] = useState(false);
  const [resourceSavingId, setResourceSavingId] = useState<string | null>(null);
  const [resourcePendingDeleteId, setResourcePendingDeleteId] = useState<string | null>(null);
  const [creatingResource, setCreatingResource] = useState(false);
  const [newResource, setNewResource] = useState<NewClinicResource>({
    name: "",
    resource_type: "room",
    capacity: 1,
    notes: "",
  });

  const [providerProfiles, setProviderProfiles] = useState<StaffProfile[]>([]);
  const [providerDisplayNameByStaffId, setProviderDisplayNameByStaffId] = useState<Record<string, string>>({});
  const [providerOverridesLoading, setProviderOverridesLoading] = useState(false);
  const [providerSaving, setProviderSaving] = useState(false);
  const [selectedProviderId, setSelectedProviderId] = useState<string>("");
  const [useProviderWorkingHoursOverride, setUseProviderWorkingHoursOverride] = useState(false);
  const [providerWorkingHours, setProviderWorkingHours] = useState<WorkingHours>({});
  const [useProviderAppointmentTypesOverride, setUseProviderAppointmentTypesOverride] = useState(false);
  const [providerAppointmentTypes, setProviderAppointmentTypes] = useState<AppointmentType[]>([]);
  const [useProviderQueueModeOverride, setUseProviderQueueModeOverride] = useState(false);
  const [providerDailyQueueModes, setProviderDailyQueueModes] = useState<DailyQueueModes>({ ...DEFAULT_DAILY_QUEUE_MODES });

  const isDoctorOverridesTab = activeTab === "doctor-overrides";
  const ownProviderIds = providerProfiles
    .filter((provider) => provider.userId === user?.id)
    .map((provider) => provider.id);
  const canManageOwnDoctorOverrides = !canManageSettings && ownProviderIds.length > 0;
  const canEditDoctorOverrides =
    canManageSettings
    || (isDoctorOverridesTab && canManageOwnDoctorOverrides && ownProviderIds.includes(selectedProviderId));
  const isReadOnlySettings = isDoctorOverridesTab ? !canEditDoctorOverrides : !canManageSettings;
  const canPotentiallyEditOwnDoctorOverrides =
    !canManageSettings
    && Boolean(scopedStaffProfile?.id)
    && scopedStaffProfile?.user_id === user?.id
    && isProviderRole(scopedStaffProfile?.role || "staff", roleDefinitions)
    && scopedStaffProfile?.user_id !== clinic?.owner_id;

  const resourceTypeOptions = [
    { value: "room", label: t("clinicSettings.resources.types.room", "Room") },
    { value: "equipment", label: t("clinicSettings.resources.types.equipment", "Equipment") },
    { value: "station", label: t("clinicSettings.resources.types.station", "Station") },
    { value: "other", label: t("clinicSettings.resources.types.other", "Other") },
  ];

  const fetchClinic = useCallback(async () => {
    if (!scopedClinic?.id) return;
    const { data, error } = await supabase
      .from("clinics")
      .select("*")
      .eq("id", scopedClinic.id)
      .single();

    if (error) {
      toast({
        title: "Error",
        description: "Failed to load clinic data",
        variant: "destructive",
      });
      return;
    }

    if (data) {
      setClinic(data);
      setName(data.name || "");
      setNameAr(data.name_ar || "");
      setSpecialty(data.specialty || "");
      setPhone(data.phone || "");
      setEmail(data.email || "");
      setAddress(data.address || "");
      setCity(data.city || "");

      const settings = parseClinicSettings(data.settings);
      setWorkingHours(settings.working_hours || {});
      setAllowWalkIns(settings.allow_walk_ins ?? true);
      setAvgDuration(settings.average_appointment_duration || 15);
      setBufferTime(settings.buffer_time || 5);
      setMaxQueueSize(settings.max_queue_size || 50);
      setPaymentMethods({
        cash: settings.payment_methods?.cash === true,
        card: settings.payment_methods?.card === true,
        insurance: settings.payment_methods?.insurance === true,
        online: settings.payment_methods?.online === true,
      });
      setAppointmentTypes(Array.isArray(settings.appointment_types) ? settings.appointment_types : []);

      if (settings.daily_queue_modes) {
        const migratedModes: DailyQueueModes = {
          monday: parseQueueMode(settings.daily_queue_modes.monday),
          tuesday: parseQueueMode(settings.daily_queue_modes.tuesday),
          wednesday: parseQueueMode(settings.daily_queue_modes.wednesday),
          thursday: parseQueueMode(settings.daily_queue_modes.thursday),
          friday: parseQueueMode(settings.daily_queue_modes.friday),
          saturday: parseQueueMode(settings.daily_queue_modes.saturday),
          sunday: parseQueueMode(settings.daily_queue_modes.sunday),
        };
        setDailyQueueModes(migratedModes);
        setPreviewTargetMode(migratedModes[getDayKeyFromDate(new Date())]);
      } else {
        setDailyQueueModes({ ...DEFAULT_DAILY_QUEUE_MODES });
        setPreviewTargetMode(DEFAULT_DAILY_QUEUE_MODES[getDayKeyFromDate(new Date())]);
      }
    }
  }, [scopedClinic]);

  const fetchResources = useCallback(async () => {
    if (!scopedClinic?.id) return;

    setResourcesLoading(true);
    const { data, error } = await supabase
      .from("clinic_resources")
      .select("*")
      .eq("clinic_id", scopedClinic.id)
      .order("display_order", { ascending: true })
      .order("name", { ascending: true });

    if (error) {
      toast({
        title: t("errors.error", "Error"),
        description: t("clinicSettings.resources.toasts.loadFailed", "Failed to load clinic resources"),
        variant: "destructive",
      });
      setResourcesLoading(false);
      return;
    }

    setResources(data ?? []);
    setResourcesLoading(false);
  }, [scopedClinic, t]);

  useEffect(() => {
    if (!loading && !user) {
      navigate("/auth/login");
      return;
    }
    if (user && scopedClinic?.id) {
      fetchClinic();
    }
  }, [user, loading, navigate, fetchClinic, scopedClinic?.id]);

  useEffect(() => {
    if (user && scopedClinic?.id && activeTab === "resources") {
      fetchResources();
    }
  }, [user, scopedClinic?.id, activeTab, fetchResources]);

  const fetchProviderOverrides = useCallback(async () => {
    if (!scopedClinic?.id || !clinic || activeTab !== "doctor-overrides") return;

    setProviderOverridesLoading(true);
    try {
      const clinicStaff = await staffService.getStaffByClinic(scopedClinic.id);
      const providers = clinicStaff
        .filter((member) => isProviderRole(member.role || "staff", roleDefinitions))
        .filter((member) => member.userId !== clinic.owner_id);

      let editableProviders = canManageSettings
        ? providers
        : providers.filter((provider) => provider.userId === user?.id);

      if (!canManageSettings && editableProviders.length === 0 && user?.id) {
        const fallbackSelfProvider = await staffService.getStaffByClinicAndUser(scopedClinic.id, user.id);
        if (
          fallbackSelfProvider
          && fallbackSelfProvider.userId !== clinic.owner_id
          && isProviderRole(fallbackSelfProvider.role || "staff", roleDefinitions)
        ) {
          editableProviders = [fallbackSelfProvider];
        }
      }

      const userIds = [...new Set(editableProviders.map((provider) => provider.userId))];
      const profileNameByUserId = new Map<string, string>();

      if (userIds.length > 0) {
        const { data: profileData, error: profileError } = await supabase
          .from("profiles")
          .select("id, full_name")
          .in("id", userIds);

        if (profileError) {
          throw profileError;
        }

        const profileRows = (profileData as ProfileNameRow[] | null) ?? [];
        for (const profileRow of profileRows) {
          const fullName = profileRow.full_name.trim();
          if (fullName.length > 0) {
            profileNameByUserId.set(profileRow.id, fullName);
          }
        }
      }

      let fallbackCounter = 1;
      const displayNameByStaffId = editableProviders.reduce<Record<string, string>>((acc, provider) => {
        const profileName = profileNameByUserId.get(provider.userId);
        if (profileName) {
          acc[provider.id] = profileName;
          return acc;
        }

        const specialization = provider.specialization?.trim();
        if (specialization) {
          acc[provider.id] = t(
            "clinicSettings.doctorOverrides.fallbackDoctorWithSpecialty",
            "Doctor - {{specialty}}",
            { specialty: specialization }
          );
          return acc;
        }

        acc[provider.id] = t("clinicSettings.doctorOverrides.fallbackDoctorName", "Doctor {{count}}", {
          count: fallbackCounter,
        });
        fallbackCounter += 1;
        return acc;
      }, {});

      setProviderProfiles(editableProviders);
      setProviderDisplayNameByStaffId(displayNameByStaffId);
      setSelectedProviderId((currentProviderId) => {
        if (!canManageSettings) {
          const selfProviderId = editableProviders.find((provider) => provider.userId === user?.id)?.id;
          if (selfProviderId) {
            return selfProviderId;
          }

          if (
            scopedStaffProfile
            && scopedStaffProfile.user_id === user?.id
            && isProviderRole(scopedStaffProfile.role || "staff", roleDefinitions)
          ) {
            return scopedStaffProfile.id;
          }
        }

        if (editableProviders.some((provider) => provider.id === currentProviderId)) {
          return currentProviderId;
        }
        return editableProviders[0]?.id ?? "";
      });
    } catch (error: unknown) {
      setProviderProfiles([]);
      setProviderDisplayNameByStaffId({});
      setSelectedProviderId("");
      toast({
        title: t("errors.error", "Error"),
        description: error instanceof Error
          ? error.message
          : t("clinicSettings.doctorOverrides.toasts.loadFailed", "Failed to load doctor settings"),
        variant: "destructive",
      });
    } finally {
      setProviderOverridesLoading(false);
    }
  }, [
    activeTab,
    canManageSettings,
    clinic,
    roleDefinitions,
    scopedClinic?.id,
    scopedStaffProfile,
    t,
    user?.id,
  ]);

  useEffect(() => {
    if (user && scopedClinic?.id && activeTab === "doctor-overrides") {
      fetchProviderOverrides();
    }
  }, [activeTab, fetchProviderOverrides, scopedClinic?.id, user]);

  useEffect(() => {
    if (activeTab !== "doctor-overrides") {
      return;
    }

    const selectedProvider = providerProfiles.find((provider) => provider.id === selectedProviderId);
    if (!selectedProvider) {
      setUseProviderWorkingHoursOverride(false);
      setProviderWorkingHours({ ...workingHours });
      setUseProviderAppointmentTypesOverride(false);
      setProviderAppointmentTypes(
        cloneAppointmentTypes(appointmentTypes.length > 0 ? appointmentTypes : [DEFAULT_APPOINTMENT_TYPE])
      );
      setUseProviderQueueModeOverride(false);
      setProviderDailyQueueModes({ ...dailyQueueModes });
      return;
    }

    const parsedWorkingHours = parseWorkingHoursOverride(selectedProvider.workingHours);
    const parsedAppointmentTypes = parseAppointmentTypesOverride(selectedProvider.appointmentTypesOverride);
    const parsedDailyModes = parseDailyQueueModesOverride(selectedProvider.dailyQueueModesOverride);

    setUseProviderWorkingHoursOverride(Boolean(parsedWorkingHours && Object.keys(parsedWorkingHours).length > 0));
    setProviderWorkingHours(parsedWorkingHours ? { ...parsedWorkingHours } : { ...workingHours });

    setUseProviderAppointmentTypesOverride(Boolean(parsedAppointmentTypes && parsedAppointmentTypes.length > 0));
    setProviderAppointmentTypes(
      cloneAppointmentTypes(
        parsedAppointmentTypes ?? (appointmentTypes.length > 0 ? appointmentTypes : [DEFAULT_APPOINTMENT_TYPE])
      )
    );

    setUseProviderQueueModeOverride(Boolean(parsedDailyModes && Object.keys(parsedDailyModes).length > 0));
    setProviderDailyQueueModes({
      ...dailyQueueModes,
      ...(parsedDailyModes ?? {}),
    });
  }, [activeTab, appointmentTypes, dailyQueueModes, providerProfiles, selectedProviderId, workingHours]);

  const handleSaveBasicInfo = async () => {
    if (!canManageSettings) {
      toast({ title: "Permission denied", description: "You cannot edit clinic settings.", variant: "destructive" });
      return;
    }

    if (!clinic) {
      toast({ title: "Clinic not loaded", description: "Please try again.", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      await clinicService.updateClinic(clinic.id, { name, nameAr, specialty, phone, email, address, city });
      toast({ title: "Saved", description: "Basic information updated" });
    } catch (error: unknown) {
      toast({ title: "Error", description: error instanceof Error ? error.message : "Failed to update", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSchedule = async () => {
    if (!canManageSettings) {
      toast({ title: "Permission denied", description: "You cannot edit clinic settings.", variant: "destructive" });
      return;
    }

    if (!clinic) {
      toast({ title: "Clinic not loaded", description: "Please try again.", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const operatingHours: any = {};
      Object.keys(workingHours).forEach(day => {
        const dayData = workingHours[day];
        operatingHours[day] = {
          is_open: !dayData.closed,
          start: dayData.open || "09:00",
          end: dayData.close || "18:00"
        };
      });

      const updatedSettings = {
        ...(clinic.settings as any),
        working_hours: workingHours,
        operating_hours: operatingHours,
        slot_duration: avgDuration,
        allow_walk_ins: allowWalkIns,
        average_appointment_duration: avgDuration,
        buffer_time: bufferTime,
        max_queue_size: maxQueueSize,
        payment_methods: paymentMethods,
        appointment_types: appointmentTypes,
      };

      const { error } = await supabase.from("clinics").update({ settings: updatedSettings }).eq("id", clinic.id);
      if (error) throw error;
      toast({ title: "Saved", description: "Settings updated" });
    } catch (error: any) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveQueueModes = async () => {
    if (!canManageSettings) {
      toast({ title: "Permission denied", description: "You cannot edit clinic settings.", variant: "destructive" });
      return;
    }

    if (!clinic) return;
    setSaving(true);
    try {
      const updatedSettings = { ...(clinic.settings as any), daily_queue_modes: dailyQueueModes };
      await clinicService.updateClinicSettings(clinic.id, updatedSettings);
      toast({ title: "Saved", description: "Queue configuration updated" });
    } catch (error: unknown) {
      toast({ title: "Error", description: error instanceof Error ? error.message : "Failed to update", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDoctorOverrides = async () => {
    if (!canEditDoctorOverrides) {
      toast({ title: "Permission denied", description: "You cannot edit clinic settings.", variant: "destructive" });
      return;
    }

    const selectedProvider = providerProfiles.find((provider) => provider.id === selectedProviderId);
    if (!selectedProvider) {
      toast({
        title: t("clinicSettings.doctorOverrides.toasts.doctorNotSelectedTitle", "Doctor not selected"),
        description: t("clinicSettings.doctorOverrides.toasts.doctorNotSelectedDescription", "Please select a doctor."),
        variant: "destructive",
      });
      return;
    }

    const normalizedAppointmentTypes = useProviderAppointmentTypesOverride
      ? providerAppointmentTypes
          .map((type) => ({
            name: String(type.name || "").trim(),
            label: String(type.label || type.name || "").trim(),
            duration: Number.isFinite(type.duration) ? Math.max(5, Math.trunc(type.duration)) : 15,
            price: typeof type.price === "number" ? type.price : undefined,
          }))
          .filter((type) => type.name.length > 0 && type.label.length > 0)
      : null;

    if (useProviderAppointmentTypesOverride && (!normalizedAppointmentTypes || normalizedAppointmentTypes.length === 0)) {
      toast({
        title: t("clinicSettings.doctorOverrides.toasts.invalidAppointmentTypesTitle", "Invalid appointment types"),
        description: t(
          "clinicSettings.doctorOverrides.toasts.invalidAppointmentTypesDescription",
          "Add at least one appointment type for this doctor."
        ),
        variant: "destructive",
      });
      return;
    }

    const normalizedQueueModes = useProviderQueueModeOverride
      ? DAY_KEYS.reduce<Partial<DailyQueueModes>>((acc, dayKey) => {
          const mode = providerDailyQueueModes[dayKey];
          if (isSupportedQueueMode(mode)) {
            acc[dayKey] = mode;
          }
          return acc;
        }, {})
      : null;

    setProviderSaving(true);
    try {
      const updatedProvider = await staffService.updateDoctorOverrides(selectedProvider.id, {
        workingHours: useProviderWorkingHoursOverride ? providerWorkingHours : null,
        appointmentTypesOverride: normalizedAppointmentTypes,
        dailyQueueModesOverride: normalizedQueueModes,
      });

      setProviderProfiles((currentProviders) =>
        currentProviders.map((provider) => (provider.id === updatedProvider.id ? updatedProvider : provider))
      );

      toast({
        title: "Saved",
        description: t("clinicSettings.doctorOverrides.toasts.savedDescription", "Doctor settings updated"),
      });
    } catch (error: unknown) {
      toast({
        title: "Error",
        description: error instanceof Error
          ? error.message
          : t("clinicSettings.doctorOverrides.toasts.saveFailed", "Failed to save doctor settings"),
        variant: "destructive",
      });
    } finally {
      setProviderSaving(false);
    }
  };

  const updateResourceLocal = (
    resourceId: string,
    updates: Partial<Pick<ClinicResourceRow, "name" | "resource_type" | "capacity" | "notes" | "is_active" | "display_order">>
  ) => {
    setResources((previousResources) =>
      previousResources.map((resource) =>
        resource.id === resourceId ? { ...resource, ...updates } : resource
      )
    );
  };

  const handleCreateResource = async () => {
    if (!canManageSettings) {
      toast({ title: "Permission denied", description: "You cannot edit clinic settings.", variant: "destructive" });
      return;
    }

    if (!clinic) {
      toast({ title: "Clinic not loaded", description: "Please try again.", variant: "destructive" });
      return;
    }

    const normalizedName = newResource.name.trim();
    const normalizedCapacity = Number.isFinite(newResource.capacity)
      ? Math.max(1, Math.trunc(newResource.capacity))
      : 1;

    if (!normalizedName) {
      toast({
        title: t("errors.error", "Error"),
        description: t("clinicSettings.resources.toasts.nameRequired", "Please enter a resource name."),
        variant: "destructive",
      });
      return;
    }

    setCreatingResource(true);
    try {
      const { data, error } = await supabase.rpc("create_clinic_resource", {
        p_clinic_id: clinic.id,
        p_name: normalizedName,
        p_resource_type: newResource.resource_type,
        p_capacity: normalizedCapacity,
        p_notes: newResource.notes.trim() || null,
        p_created_by: user?.id ?? null,
      });

      if (error || !data) {
        throw error ?? new Error("Resource was not created");
      }

      const insertedResource = data as ClinicResourceRow;

      setResources((previousResources) =>
        [...previousResources, insertedResource].sort((a, b) => {
          if (a.display_order !== b.display_order) {
            return a.display_order - b.display_order;
          }
          return a.name.localeCompare(b.name);
        })
      );
      setNewResource({ name: "", resource_type: "room", capacity: 1, notes: "" });
      toast({
        title: t("common.success", "Success"),
        description: t("clinicSettings.resources.toasts.addSuccess", "Resource added"),
      });
    } catch (error: unknown) {
      toast({
        title: t("errors.error", "Error"),
        description: error instanceof Error
          ? error.message
          : t("clinicSettings.resources.toasts.addFailed", "Failed to add resource"),
        variant: "destructive",
      });
    } finally {
      setCreatingResource(false);
    }
  };

  const handleSaveResource = async (resourceId: string) => {
    if (!canManageSettings) {
      toast({ title: "Permission denied", description: "You cannot edit clinic settings.", variant: "destructive" });
      return;
    }

    if (!clinic) {
      toast({ title: "Clinic not loaded", description: "Please try again.", variant: "destructive" });
      return;
    }

    const targetResource = resources.find((resource) => resource.id === resourceId);
    if (!targetResource) {
      return;
    }

    const normalizedName = targetResource.name.trim();
    const normalizedCapacity = Number.isFinite(targetResource.capacity)
      ? Math.max(1, Math.trunc(targetResource.capacity))
      : 1;

    if (!normalizedName) {
      toast({
        title: t("errors.error", "Error"),
        description: t("clinicSettings.resources.toasts.nameRequired", "Please enter a resource name."),
        variant: "destructive",
      });
      return;
    }

    setResourceSavingId(resourceId);
    try {
      const { error } = await supabase
        .from("clinic_resources")
        .update({
          name: normalizedName,
          resource_type: targetResource.resource_type,
          capacity: normalizedCapacity,
          notes: targetResource.notes?.trim() || null,
          is_active: targetResource.is_active,
          display_order: targetResource.display_order,
        })
        .eq("id", resourceId)
        .eq("clinic_id", clinic.id);

      if (error) {
        throw error;
      }

      updateResourceLocal(resourceId, {
        name: normalizedName,
        capacity: normalizedCapacity,
        notes: targetResource.notes?.trim() || null,
      });
      toast({
        title: t("common.success", "Success"),
        description: t("clinicSettings.resources.toasts.updateSuccess", "Resource updated"),
      });
    } catch (error: unknown) {
      toast({
        title: t("errors.error", "Error"),
        description: error instanceof Error
          ? error.message
          : t("clinicSettings.resources.toasts.updateFailed", "Failed to update resource"),
        variant: "destructive",
      });
    } finally {
      setResourceSavingId(null);
    }
  };

  const handleDeleteResource = (resourceId: string) => {
    if (!canManageSettings) {
      toast({ title: "Permission denied", description: "You cannot edit clinic settings.", variant: "destructive" });
      return;
    }

    if (!clinic) {
      toast({ title: "Clinic not loaded", description: "Please try again.", variant: "destructive" });
      return;
    }

    setResourcePendingDeleteId(resourceId);
  };

  const confirmDeleteResource = async () => {
    if (!resourcePendingDeleteId) {
      return;
    }

    if (!canManageSettings) {
      toast({ title: "Permission denied", description: "You cannot edit clinic settings.", variant: "destructive" });
      return;
    }

    if (!clinic) {
      toast({ title: "Clinic not loaded", description: "Please try again.", variant: "destructive" });
      return;
    }

    setResourceSavingId(resourcePendingDeleteId);
    try {
      const { error } = await supabase
        .from("clinic_resources")
        .delete()
        .eq("id", resourcePendingDeleteId)
        .eq("clinic_id", clinic.id);

      if (error) {
        throw error;
      }

      setResources((previousResources) => previousResources.filter((resource) => resource.id !== resourcePendingDeleteId));
      setResourcePendingDeleteId(null);
      toast({
        title: t("common.success", "Success"),
        description: t("clinicSettings.resources.toasts.deleteSuccess", "Resource removed"),
      });
    } catch (error: unknown) {
      toast({
        title: t("errors.error", "Error"),
        description: error instanceof Error
          ? error.message
          : t("clinicSettings.resources.toasts.deleteFailed", "Failed to delete resource"),
        variant: "destructive",
      });
    } finally {
      setResourceSavingId(null);
    }
  };

  const updateDayHours = (day: string, field: keyof WorkingDayConfig, value: WorkingDayConfig[keyof WorkingDayConfig]) => {
    setWorkingHours((prev) => ({ ...prev, [day]: { ...prev[day], [field]: value } }));
  };

  const updateDayQueueMode = (day: keyof DailyQueueModes, mode: QueueMode) => {
    setDailyQueueModes((prev) => ({ ...prev, [day]: mode }));
    if (day === getDayKeyFromDate(new Date())) {
      setPreviewTargetMode(mode);
    }
    setQueueModePreview(null);
  };

  const updateProviderDayHours = (day: keyof DailyQueueModes, field: keyof WorkingDayConfig, value: WorkingDayConfig[keyof WorkingDayConfig]) => {
    setProviderWorkingHours((prev) => ({ ...prev, [day]: { ...prev[day], [field]: value } }));
  };

  const updateProviderDayQueueMode = (day: keyof DailyQueueModes, mode: QueueMode) => {
    setProviderDailyQueueModes((prev) => ({ ...prev, [day]: mode }));
  };

  const handlePreviewQueueMode = async () => {
    if (!clinic?.id) {
      return;
    }

    setQueueModePreviewLoading(true);
    try {
      const now = new Date();
      const scheduleData = await queueService.getDailySchedule(
        undefined,
        toLocalDateString(now),
        true,
        undefined,
        clinic.id
      );

      // Boundary cast: web/core QueueEntry unify in Phase 5 (kills this cast).
      const preview = previewQueueModeTransition(
        scheduleData.schedule as unknown as Parameters<typeof previewQueueModeTransition>[0],
        previewTargetMode,
        now,
      );
      setQueueModePreview(preview);

      if (preview.projectedOrder.length === 0) {
        toast({
          title: "No active queue entries",
          description: "There are no scheduled or waiting patients to simulate right now.",
        });
      }
    } catch (error: unknown) {
      toast({
        title: "Preview failed",
        description: error instanceof Error ? error.message : "Unable to generate queue mode preview.",
        variant: "destructive",
      });
    } finally {
      setQueueModePreviewLoading(false);
    }
  };

  const days = DAY_KEYS;

  if (loading || accessLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="animate-spin rounded-full h-8 w-8 border-2 border-border border-t-primary"></div>
      </div>
    );
  }

  if (!canViewSettings) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="max-w-md rounded-lg border border-border bg-card p-8 text-center">
          <div className="w-12 h-12 rounded-lg bg-muted flex items-center justify-center mx-auto mb-4">
            <Shield className="w-6 h-6 text-muted-foreground" />
          </div>
          <p className="font-medium text-foreground mb-1">Permission Required</p>
          <p className="text-sm text-muted-foreground">Your role does not include access to clinic settings.</p>
        </div>
      </div>
    );
  }

  const tabConfig: Record<string, { title: string; description: string; icon: React.ElementType }> = {
    basic: { title: "General", description: "Clinic profile and contact information", icon: Building2 },
    schedule: { title: "Schedule", description: "Working hours and appointment settings", icon: Clock },
    queue: { title: "Queue Mode", description: "Configure how your queue operates", icon: ListOrdered },
    appointments: { title: "Appointments", description: "Appointment types and durations", icon: CalendarClock },
    "doctor-overrides": {
      title: t("clinicSettings.doctorOverrides.tab.title", "Doctor Settings"),
      description: t(
        "clinicSettings.doctorOverrides.tab.description",
        "Set what each doctor can personalize: hours, appointment types, and queue mode."
      ),
      icon: Users,
    },
    resources: {
      title: t("clinicSettings.resources.tab.title", "Resources"),
      description: t("clinicSettings.resources.tab.description", "Rooms and equipment available for care"),
      icon: Stethoscope,
    },
    payment: { title: "Payments", description: "Accepted payment methods", icon: CreditCard },
  };

  const currentTab = tabConfig[activeTab] || tabConfig.basic;
  const TabIcon = currentTab.icon;

  // Shared input styles for sharper look
  const inputClass = "h-9 rounded-[4px] border-border/60 focus:border-foreground/40 transition-colors";
  const selectTriggerClass = "h-9 rounded-[4px] border-border/60";
  const pendingDeleteResource = resources.find((resource) => resource.id === resourcePendingDeleteId) ?? null;
  const selectedProvider = providerProfiles.find((provider) => provider.id === selectedProviderId) ?? null;
  const workingHoursOverrideEditable = canEditDoctorOverrides && useProviderWorkingHoursOverride;
  const appointmentTypesOverrideEditable = canEditDoctorOverrides && useProviderAppointmentTypesOverride;
  const queueModeOverrideEditable = canEditDoctorOverrides && useProviderQueueModeOverride;
  const getOverrideCardClass = (isEditable: boolean) =>
    cn(
      "rounded-[4px] border p-4 space-y-4 transition-colors",
      isEditable
        ? "border-success/55 bg-success/5"
        : "border-border"
    );
  const getProviderDisplayName = (provider: StaffProfile): string => {
    const mappedDisplayName = providerDisplayNameByStaffId[provider.id];
    if (mappedDisplayName) {
      return mappedDisplayName;
    }

    const specialization = provider.specialization?.trim();
    if (specialization) {
      return t("clinicSettings.doctorOverrides.fallbackDoctorWithSpecialty", "Doctor - {{specialty}}", {
        specialty: specialization,
      });
    }

    return t("clinicSettings.doctorOverrides.fallbackDoctor", "Doctor");
  };

  return (
    <div className="max-w-3xl">
      {/* Header */}
      <div className="mb-8">
        <div className="flex items-center gap-2.5 mb-1">
          <TabIcon className="w-4 h-4 text-foreground" />
          <h1 className="text-lg font-semibold tracking-tight">{currentTab.title}</h1>
        </div>
        <p className="text-sm text-muted-foreground">{currentTab.description}</p>
      </div>

      {isReadOnlySettings && (
        <div className="mb-5 rounded-[4px] border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
          {isDoctorOverridesTab
            ? "You have view-only access to clinic settings for this role."
            : canPotentiallyEditOwnDoctorOverrides
              ? "This section is owner-only. Use Doctor Settings to edit your personal overrides."
              : "You have view-only access to clinic settings for this role."}
          {!isDoctorOverridesTab && canPotentiallyEditOwnDoctorOverrides && (
            <div className="mt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-[4px]"
                onClick={() => navigate("/clinic/settings?tab=doctor-overrides")}
              >
                Go to Doctor Settings
              </Button>
            </div>
          )}
        </div>
      )}

      {/* BASIC INFO */}
      {activeTab === "basic" && (
        <fieldset
          disabled={isReadOnlySettings}
          className={cn("space-y-5", isReadOnlySettings && "pointer-events-none")}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label className="text-xs text-muted-foreground mb-1.5 block">Clinic Name (English)</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Medical Center" className={inputClass} />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground mb-1.5 block">Clinic Name (Arabic)</Label>
              <Input value={nameAr} onChange={(e) => setNameAr(e.target.value)} placeholder="المركز الطبي" dir="rtl" className={inputClass} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label className="text-xs text-muted-foreground mb-1.5 block">Specialty</Label>
              <Input value={specialty} onChange={(e) => setSpecialty(e.target.value)} placeholder="General Practice" className={inputClass} />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground mb-1.5 block">Phone</Label>
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+212 XXX XXX XXX" className={inputClass} />
            </div>
          </div>

          <div>
            <Label className="text-xs text-muted-foreground mb-1.5 block">Email</Label>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="clinic@example.com" className={inputClass} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label className="text-xs text-muted-foreground mb-1.5 block">Address</Label>
              <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="123 Medical Street" className={inputClass} />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground mb-1.5 block">City</Label>
              <Input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Casablanca" className={inputClass} />
            </div>
          </div>

          <Button onClick={handleSaveBasicInfo} disabled={saving || !canManageSettings} size="sm" className="rounded-[4px] bg-foreground text-background hover:bg-foreground/90">
            <Save className="w-4 h-4 mr-2" />
            {saving ? "Saving..." : "Save Changes"}
          </Button>
        </fieldset>
      )}

      {/* SCHEDULE */}
      {activeTab === "schedule" && (
        <fieldset
          disabled={isReadOnlySettings}
          className={cn("space-y-8", isReadOnlySettings && "pointer-events-none")}
        >
          {/* Working Hours */}
          <div>
            <h3 className="text-sm font-medium mb-4">Working Hours</h3>
            <div className="space-y-1.5">
              {days.map((day) => {
                const dayData = workingHours[day] || { closed: false, open: "09:00", close: "18:00" };
                const isClosed = dayData.closed ?? false;
                return (
                  <div key={day} className="flex items-center h-9 gap-4">
                    <span className="w-24 text-sm capitalize text-foreground/80">{day}</span>
                    <Switch
                      checked={!isClosed}
                      onCheckedChange={(checked) => updateDayHours(day, "closed", !checked)}
                      className="data-[state=checked]:bg-foreground"
                    />
                    {!isClosed ? (
                      <div className="flex items-center gap-2 text-sm">
                        <Input
                          type="time"
                          value={dayData.open || "09:00"}
                          onChange={(e) => updateDayHours(day, "open", e.target.value)}
                          className={cn(inputClass, "w-[110px]")}
                        />
                        <span className="text-muted-foreground text-xs">→</span>
                        <Input
                          type="time"
                          value={dayData.close || "18:00"}
                          onChange={(e) => updateDayHours(day, "close", e.target.value)}
                          className={cn(inputClass, "w-[110px]")}
                        />
                      </div>
                    ) : (
                      <span className="text-sm text-muted-foreground">Closed</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Other Settings */}
          <div className="space-y-4">
            <div className="flex items-center justify-between py-1">
              <div>
                <p className="text-sm font-medium">Walk-ins Allowed</p>
                <p className="text-xs text-muted-foreground">Accept patients without appointments</p>
              </div>
              <Switch checked={allowWalkIns} onCheckedChange={setAllowWalkIns} className="data-[state=checked]:bg-foreground" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <Label className="text-xs text-muted-foreground mb-1.5 block">Avg. Duration (min)</Label>
                <Input type="number" value={avgDuration} onChange={(e) => setAvgDuration(parseInt(e.target.value) || 15)} min="5" max="120" className={inputClass} />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground mb-1.5 block">Buffer Time (min)</Label>
                <Input type="number" value={bufferTime} onChange={(e) => setBufferTime(parseInt(e.target.value) || 0)} min="0" max="60" className={inputClass} />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground mb-1.5 block">Max Queue Size</Label>
                <Input type="number" value={maxQueueSize} onChange={(e) => setMaxQueueSize(parseInt(e.target.value) || 50)} min="1" max="200" className={inputClass} />
              </div>
            </div>
          </div>

          <Button onClick={handleSaveSchedule} disabled={saving || !canManageSettings} size="sm" className="rounded-[4px] bg-foreground text-background hover:bg-foreground/90">
            <Save className="w-4 h-4 mr-2" />
            {saving ? "Saving..." : "Save Schedule"}
          </Button>
        </fieldset>
      )}

      {/* QUEUE MODE */}
      {activeTab === "queue" && (
        <fieldset
          disabled={isReadOnlySettings}
          className={cn("space-y-6", isReadOnlySettings && "pointer-events-none")}
        >
          {/* Mode Explanation Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="group relative p-4 bg-muted/40 hover:bg-muted/60 transition-colors">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-[4px] bg-foreground flex items-center justify-center flex-shrink-0">
                  <Users className="w-4 h-4 text-background" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-sm font-semibold text-foreground">Free Queue</h4>
                  <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                    Walk-in style. Patients join in order and are called when ready. Best for high-volume clinics.
                  </p>
                </div>
              </div>
            </div>
            <div className="group relative p-4 bg-muted/40 hover:bg-muted/60 transition-colors">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-[4px] bg-foreground flex items-center justify-center flex-shrink-0">
                  <Timer className="w-4 h-4 text-background" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-sm font-semibold text-foreground">Time Slots</h4>
                  <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                    Scheduled appointments at specific times. Predictable wait times. Best for planned visits.
                  </p>
                </div>
              </div>
            </div>
            <div className="group relative p-4 bg-muted/40 hover:bg-muted/60 transition-colors">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-[4px] bg-foreground flex items-center justify-center flex-shrink-0">
                  <CalendarClock className="w-4 h-4 text-background" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-sm font-semibold text-foreground">Hybrid</h4>
                  <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                    Mixed lane. Keep timed appointments and still accept no-time overflow patients in one queue day.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Weekly Configuration */}
          <div>
            <h3 className="text-sm font-medium mb-3">Weekly Configuration</h3>
            <div className="space-y-1.5">
              {days.map((day) => {
                const dayKey = day as keyof DailyQueueModes;
                const currentMode = dailyQueueModes[dayKey];
                return (
                  <div key={day} className="flex items-center h-9 gap-4">
                    <span className="w-24 text-sm capitalize text-foreground/80">{day}</span>
                    <Select value={currentMode} onValueChange={(value: QueueMode) => updateDayQueueMode(dayKey, value)}>
                      <SelectTrigger className={cn(selectTriggerClass, "w-36")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="rounded-[4px]">
                        <SelectItem value="fluid" className="rounded-[2px]">
                          <span className="flex items-center gap-2">
                            <Users className="w-3 h-3" />
                            Free Queue
                          </span>
                        </SelectItem>
                        <SelectItem value="slotted" className="rounded-[2px]">
                          <span className="flex items-center gap-2">
                            <Timer className="w-3 h-3" />
                            Time Slots
                          </span>
                        </SelectItem>
                        <SelectItem value="hybrid" className="rounded-[2px]">
                          <span className="flex items-center gap-2">
                            <CalendarClock className="w-3 h-3" />
                            Hybrid
                          </span>
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Quick Actions */}
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              className="rounded-[4px] text-xs"
              onClick={() => {
                setDailyQueueModes({ monday: QueueMode.FLUID, tuesday: QueueMode.FLUID, wednesday: QueueMode.FLUID, thursday: QueueMode.FLUID, friday: QueueMode.FLUID, saturday: QueueMode.FLUID, sunday: QueueMode.FLUID });
                setPreviewTargetMode(QueueMode.FLUID);
                setQueueModePreview(null);
              }}
            >
              <Users className="w-3 h-3 mr-1.5" />
              All Free Queue
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="rounded-[4px] text-xs"
              onClick={() => {
                setDailyQueueModes({ monday: QueueMode.SLOTTED, tuesday: QueueMode.SLOTTED, wednesday: QueueMode.SLOTTED, thursday: QueueMode.SLOTTED, friday: QueueMode.SLOTTED, saturday: QueueMode.SLOTTED, sunday: QueueMode.SLOTTED });
                setPreviewTargetMode(QueueMode.SLOTTED);
                setQueueModePreview(null);
              }}
            >
              <Timer className="w-3 h-3 mr-1.5" />
              All Time Slots
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="rounded-[4px] text-xs"
              onClick={() => {
                setDailyQueueModes({ monday: QueueMode.HYBRID, tuesday: QueueMode.HYBRID, wednesday: QueueMode.HYBRID, thursday: QueueMode.HYBRID, friday: QueueMode.HYBRID, saturday: QueueMode.HYBRID, sunday: QueueMode.HYBRID });
                setPreviewTargetMode(QueueMode.HYBRID);
                setQueueModePreview(null);
              }}
            >
              <CalendarClock className="w-3 h-3 mr-1.5" />
              All Hybrid
            </Button>
          </div>

          <div className="rounded-[4px] border border-border p-4 space-y-3 bg-muted/20">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h4 className="text-sm font-medium">Mode Preview Simulator</h4>
                <p className="text-xs text-muted-foreground">
                  Dry-run queue impact for today before applying a mode change.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Select value={previewTargetMode} onValueChange={(value: QueueMode) => setPreviewTargetMode(value)}>
                  <SelectTrigger className={cn(selectTriggerClass, "w-36")}> 
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-[4px]">
                    <SelectItem value="fluid" className="rounded-[2px]">Free Queue</SelectItem>
                    <SelectItem value="slotted" className="rounded-[2px]">Time Slots</SelectItem>
                    <SelectItem value="hybrid" className="rounded-[2px]">Hybrid</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  size="sm"
                  className="rounded-[4px]"
                  disabled={queueModePreviewLoading || !clinic}
                  onClick={handlePreviewQueueMode}
                >
                  {queueModePreviewLoading ? "Simulating..." : "Preview Today"}
                </Button>
              </div>
            </div>

            {queueModePreview && (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">
                  {queueModePreview.movedCount} patients would move, {queueModePreview.unchangedCount} unchanged.
                </p>
                <div className="space-y-1.5">
                  {queueModePreview.projectedOrder.slice(0, 6).map((entry) => (
                    <div key={entry.appointmentId} className="flex items-center justify-between rounded-[4px] border border-border/70 px-2.5 py-1.5 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium truncate">{entry.patientName}</p>
                        <p className="text-muted-foreground uppercase tracking-wide">{entry.lane} lane{entry.scheduledTime ? ` • ${entry.scheduledTime}` : ""}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-medium">#{entry.currentPosition} → #{entry.projectedPosition}</p>
                        <p className={cn("text-[11px]", entry.delta === 0 ? "text-muted-foreground" : entry.delta > 0 ? "text-emerald-600" : "text-amber-600")}>
                          {entry.delta === 0 ? "no change" : entry.delta > 0 ? `up ${entry.delta}` : `down ${Math.abs(entry.delta)}`}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <Button onClick={handleSaveQueueModes} disabled={saving || !canManageSettings} size="sm" className="rounded-[4px] bg-foreground text-background hover:bg-foreground/90">
            <Save className="w-4 h-4 mr-2" />
            {saving ? "Saving..." : "Save Queue Config"}
          </Button>
        </fieldset>
      )}

      {/* APPOINTMENTS */}
      {activeTab === "appointments" && (
        <fieldset
          disabled={isReadOnlySettings}
          className={cn("space-y-5", isReadOnlySettings && "pointer-events-none")}
        >
          {/* Header Row */}
          <div className="grid grid-cols-[1fr,90px,90px,36px] gap-3 text-[11px] uppercase tracking-wide text-muted-foreground font-medium">
            <span>Type Name</span>
            <span>Duration</span>
            <span>Price</span>
            <span></span>
          </div>

          {/* Appointment Types */}
          <div className="space-y-2">
            {appointmentTypes.map((type, index) => (
              <div key={index} className="grid grid-cols-[1fr,90px,90px,36px] gap-3 items-center group">
                <Input
                  value={type.label}
                  onChange={(e) => {
                    const updated = [...appointmentTypes];
                    updated[index].label = e.target.value;
                    setAppointmentTypes(updated);
                  }}
                  className={inputClass}
                  placeholder="Type name"
                />
                <Input
                  type="number"
                  value={type.duration}
                  onChange={(e) => {
                    const updated = [...appointmentTypes];
                    updated[index].duration = parseInt(e.target.value) || 15;
                    setAppointmentTypes(updated);
                  }}
                  min="5"
                  className={inputClass}
                />
                <Input
                  type="number"
                  value={type.price ?? ''}
                  onChange={(e) => {
                    const updated = [...appointmentTypes];
                    updated[index].price = e.target.value === '' ? undefined : parseFloat(e.target.value);
                    setAppointmentTypes(updated);
                  }}
                  placeholder="—"
                  className={inputClass}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => {
                    if (appointmentTypes.length <= 1) {
                      toast({ title: "Cannot delete", description: "Need at least one type", variant: "destructive" });
                      return;
                    }
                    setAppointmentTypes(appointmentTypes.filter((_, i) => i !== index));
                  }}
                  className="h-9 w-9 rounded-[4px] text-muted-foreground hover:text-destructive opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
            ))}
          </div>

          <button
            onClick={() => {
              setAppointmentTypes([...appointmentTypes, { name: `custom_${Date.now()}`, duration: 15, label: "", price: undefined }]);
            }}
            className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <Plus className="w-4 h-4" />
            Add appointment type
          </button>

          <Button onClick={handleSaveSchedule} disabled={saving || !canManageSettings} size="sm" className="rounded-[4px] bg-foreground text-background hover:bg-foreground/90">
            <Save className="w-4 h-4 mr-2" />
            {saving ? "Saving..." : "Save Appointments"}
          </Button>
        </fieldset>
      )}

      {/* DOCTOR OVERRIDES */}
      {activeTab === "doctor-overrides" && (
        <fieldset
          disabled={isReadOnlySettings}
          className={cn("space-y-6", isReadOnlySettings && "pointer-events-none")}
        >
          <div className="p-4 bg-muted/40 rounded-[4px] space-y-1">
            <p className="text-sm text-foreground">
              {t(
                "clinicSettings.doctorOverrides.overview",
                "Start with clinic defaults, then let each doctor use their own setup when needed."
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(
                "clinicSettings.doctorOverrides.helper",
                "Allow doctor to use their own working hours, appointment types, and daily queue mode."
              )}
            </p>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">{t("clinicSettings.doctorOverrides.doctorLabel", "Doctor")}</Label>
            <Select value={selectedProviderId} onValueChange={setSelectedProviderId}>
              <SelectTrigger className={selectTriggerClass}>
                <SelectValue placeholder={t("clinicSettings.doctorOverrides.selectDoctorPlaceholder", "Select doctor")} />
              </SelectTrigger>
              <SelectContent className="rounded-[4px]">
                {providerProfiles.map((provider) => (
                  <SelectItem key={provider.id} value={provider.id}>
                    {getProviderDisplayName(provider)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {providerOverridesLoading && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <div className="animate-spin rounded-full h-4 w-4 border-2 border-border border-t-primary" />
              {t("clinicSettings.doctorOverrides.loading", "Loading doctor settings...")}
            </div>
          )}

          {!providerOverridesLoading && providerProfiles.length === 0 && (
            <div className="rounded-[4px] border border-border p-4 text-sm text-muted-foreground">
              {t("clinicSettings.doctorOverrides.empty", "No active doctors were found for this clinic.")}
            </div>
          )}

          {!providerOverridesLoading && selectedProvider && (
            <div className="space-y-5">
              <div className={getOverrideCardClass(workingHoursOverrideEditable)}>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">{t("clinicSettings.doctorOverrides.workingHours.title", "Personal Working Hours")}</p>
                    <p className="text-xs text-muted-foreground">
                      {t("clinicSettings.doctorOverrides.workingHours.description", "Allow doctor to use their own working hours.")}
                    </p>
                  </div>
                  {workingHoursOverrideEditable && (
                    <span className="rounded-full border border-success/60 bg-success/10 px-2 py-0.5 text-[11px] font-medium text-success">
                      Editable
                    </span>
                  )}
                  <Switch
                    checked={useProviderWorkingHoursOverride}
                    disabled={!canManageSettings}
                    onCheckedChange={(checked) => {
                      setUseProviderWorkingHoursOverride(checked);
                      if (checked && Object.keys(providerWorkingHours).length === 0) {
                        setProviderWorkingHours({ ...workingHours });
                      }
                    }}
                    className="data-[state=checked]:bg-foreground"
                  />
                </div>

                {useProviderWorkingHoursOverride && (
                  <div className="space-y-1.5">
                    {days.map((day) => {
                      const dayData = providerWorkingHours[day] || { closed: false, open: "09:00", close: "18:00" };
                      const isClosed = dayData.closed ?? false;
                      return (
                        <div key={day} className="flex items-center h-9 gap-4">
                          <span className="w-24 text-sm capitalize text-foreground/80">{day}</span>
                          <Switch
                            checked={!isClosed}
                            onCheckedChange={(checked) => updateProviderDayHours(day, "closed", !checked)}
                            className="data-[state=checked]:bg-foreground"
                          />
                          {!isClosed ? (
                            <div className="flex items-center gap-2 text-sm">
                              <Input
                                type="time"
                                value={dayData.open || "09:00"}
                                onChange={(event) => updateProviderDayHours(day, "open", event.target.value)}
                                className={cn(inputClass, "w-[110px]")}
                              />
                              <span className="text-muted-foreground text-xs">→</span>
                              <Input
                                type="time"
                                value={dayData.close || "18:00"}
                                onChange={(event) => updateProviderDayHours(day, "close", event.target.value)}
                                className={cn(inputClass, "w-[110px]")}
                              />
                            </div>
                          ) : (
                            <span className="text-sm text-muted-foreground">Closed</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className={getOverrideCardClass(appointmentTypesOverrideEditable)}>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">{t("clinicSettings.doctorOverrides.appointmentTypes.title", "Personal Appointment Types")}</p>
                    <p className="text-xs text-muted-foreground">
                      {t(
                        "clinicSettings.doctorOverrides.appointmentTypes.description",
                        "Allow doctor to use their own appointment types and visit durations."
                      )}
                    </p>
                  </div>
                  {appointmentTypesOverrideEditable && (
                    <span className="rounded-full border border-success/60 bg-success/10 px-2 py-0.5 text-[11px] font-medium text-success">
                      Editable
                    </span>
                  )}
                  <Switch
                    checked={useProviderAppointmentTypesOverride}
                    disabled={!canManageSettings}
                    onCheckedChange={(checked) => {
                      setUseProviderAppointmentTypesOverride(checked);
                      if (checked && providerAppointmentTypes.length === 0) {
                        setProviderAppointmentTypes(
                          cloneAppointmentTypes(appointmentTypes.length > 0 ? appointmentTypes : [DEFAULT_APPOINTMENT_TYPE])
                        );
                      }
                    }}
                    className="data-[state=checked]:bg-foreground"
                  />
                </div>

                {useProviderAppointmentTypesOverride && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-[1fr,90px,90px,36px] gap-3 text-[11px] uppercase tracking-wide text-muted-foreground font-medium">
                      <span>Type Name</span>
                      <span>Duration</span>
                      <span>Price</span>
                      <span></span>
                    </div>

                    <div className="space-y-2">
                      {providerAppointmentTypes.map((type, index) => (
                        <div key={`${type.name}-${index}`} className="grid grid-cols-[1fr,90px,90px,36px] gap-3 items-center group">
                          <Input
                            value={type.label}
                            onChange={(event) => {
                              const nextTypes = cloneAppointmentTypes(providerAppointmentTypes);
                              nextTypes[index].label = event.target.value;
                              setProviderAppointmentTypes(nextTypes);
                            }}
                            className={inputClass}
                            placeholder="Type name"
                          />
                          <Input
                            type="number"
                            min="5"
                            value={type.duration}
                            onChange={(event) => {
                              const nextTypes = cloneAppointmentTypes(providerAppointmentTypes);
                              nextTypes[index].duration = parseInt(event.target.value, 10) || 15;
                              setProviderAppointmentTypes(nextTypes);
                            }}
                            className={inputClass}
                          />
                          <Input
                            type="number"
                            value={type.price ?? ""}
                            onChange={(event) => {
                              const nextTypes = cloneAppointmentTypes(providerAppointmentTypes);
                              nextTypes[index].price = event.target.value === "" ? undefined : parseFloat(event.target.value);
                              setProviderAppointmentTypes(nextTypes);
                            }}
                            placeholder="—"
                            className={inputClass}
                          />
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => {
                              if (providerAppointmentTypes.length <= 1) {
                                toast({
                                  title: "Cannot delete",
                                  description: t(
                                    "clinicSettings.doctorOverrides.toasts.minAppointmentTypesDescription",
                                    "At least one appointment type is required."
                                  ),
                                  variant: "destructive",
                                });
                                return;
                              }
                              setProviderAppointmentTypes(providerAppointmentTypes.filter((_, itemIndex) => itemIndex !== index));
                            }}
                            className="h-9 w-9 rounded-[4px] text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      ))}
                    </div>

                    <button
                      onClick={() => {
                        setProviderAppointmentTypes([
                          ...providerAppointmentTypes,
                          {
                            name: `doctor_${Date.now()}`,
                            duration: 15,
                            label: "",
                            price: undefined,
                          },
                        ]);
                      }}
                      className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                      {t("clinicSettings.doctorOverrides.appointmentTypes.add", "Add doctor appointment type")}
                    </button>
                  </div>
                )}
              </div>

              <div className={getOverrideCardClass(queueModeOverrideEditable)}>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">{t("clinicSettings.doctorOverrides.queueMode.title", "Personal Queue Mode")}</p>
                    <p className="text-xs text-muted-foreground">
                      {t("clinicSettings.doctorOverrides.queueMode.description", "Allow doctor to use their own queue mode by day.")}
                    </p>
                  </div>
                  {queueModeOverrideEditable && (
                    <span className="rounded-full border border-success/60 bg-success/10 px-2 py-0.5 text-[11px] font-medium text-success">
                      Editable
                    </span>
                  )}
                  <Switch
                    checked={useProviderQueueModeOverride}
                    disabled={!canManageSettings}
                    onCheckedChange={(checked) => {
                      setUseProviderQueueModeOverride(checked);
                      if (checked) {
                        setProviderDailyQueueModes((currentModes) => ({ ...dailyQueueModes, ...currentModes }));
                      }
                    }}
                    className="data-[state=checked]:bg-foreground"
                  />
                </div>

                {useProviderQueueModeOverride && (
                  <div className="space-y-1.5">
                    {days.map((day) => (
                      <div key={day} className="flex items-center h-9 gap-4">
                        <span className="w-24 text-sm capitalize text-foreground/80">{day}</span>
                        <Select value={providerDailyQueueModes[day]} onValueChange={(value: QueueMode) => updateProviderDayQueueMode(day, value)}>
                          <SelectTrigger className={cn(selectTriggerClass, "w-36")}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="rounded-[4px]">
                            <SelectItem value="fluid" className="rounded-[2px]">Free Queue</SelectItem>
                            <SelectItem value="slotted" className="rounded-[2px]">Time Slots</SelectItem>
                            <SelectItem value="hybrid" className="rounded-[2px]">Hybrid</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <Button
                onClick={handleSaveDoctorOverrides}
                disabled={providerSaving || !canEditDoctorOverrides}
                size="sm"
                className="rounded-[4px] bg-foreground text-background hover:bg-foreground/90"
              >
                <Save className="w-4 h-4 mr-2" />
                {providerSaving
                  ? t("clinicSettings.doctorOverrides.actions.saving", "Saving...")
                  : t("clinicSettings.doctorOverrides.actions.save", "Save Doctor Settings")}
              </Button>
            </div>
          )}
        </fieldset>
      )}

      {/* RESOURCES */}
      {activeTab === "resources" && (
        <fieldset
          disabled={isReadOnlySettings}
          className={cn("space-y-6", isReadOnlySettings && "pointer-events-none")}
        >
          <div className="p-4 bg-muted/40 rounded-[4px]">
            <p className="text-sm text-foreground">
              {t(
                "clinicSettings.resources.overview",
                "Manage rooms and equipment available for appointments and queue operations."
              )}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              {t(
                "clinicSettings.resources.helper",
                "Resources stay clinic-scoped and can be activated or retired as operations change."
              )}
            </p>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-medium">{t("clinicSettings.resources.addTitle", "Add Resource")}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs text-muted-foreground mb-1.5 block">
                  {t("clinicSettings.resources.fields.name", "Name")}
                </Label>
                <Input
                  value={newResource.name}
                  onChange={(event) => setNewResource({ ...newResource, name: event.target.value })}
                  placeholder={t("clinicSettings.resources.placeholders.name", "Consultation Room 1")}
                  className={inputClass}
                />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground mb-1.5 block">
                  {t("clinicSettings.resources.fields.type", "Type")}
                </Label>
                <Select
                  value={newResource.resource_type}
                  onValueChange={(value) => setNewResource({ ...newResource, resource_type: value })}
                >
                  <SelectTrigger className={selectTriggerClass}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-[4px]">
                    {resourceTypeOptions.map((resourceTypeOption) => (
                      <SelectItem key={resourceTypeOption.value} value={resourceTypeOption.value} className="rounded-[2px]">
                        {resourceTypeOption.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-[130px_1fr_auto] gap-3 items-end">
              <div>
                <Label className="text-xs text-muted-foreground mb-1.5 block">
                  {t("clinicSettings.resources.fields.capacity", "Capacity")}
                </Label>
                <Input
                  type="number"
                  min="1"
                  value={newResource.capacity}
                  onChange={(event) => setNewResource({ ...newResource, capacity: parseInt(event.target.value, 10) || 1 })}
                  className={inputClass}
                />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground mb-1.5 block">
                  {t("clinicSettings.resources.fields.notes", "Notes")}
                </Label>
                <Input
                  value={newResource.notes}
                  onChange={(event) => setNewResource({ ...newResource, notes: event.target.value })}
                  placeholder={t("clinicSettings.resources.placeholders.notes", "Optional details")}
                  className={inputClass}
                />
              </div>
              <Button
                onClick={handleCreateResource}
                disabled={creatingResource || !canManageSettings}
                size="sm"
                className="h-9 rounded-[4px] bg-foreground text-background hover:bg-foreground/90"
              >
                <Plus className="w-4 h-4 mr-2" />
                {creatingResource
                  ? t("clinicSettings.resources.actions.adding", "Adding...")
                  : t("clinicSettings.resources.actions.add", "Add")}
              </Button>
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-medium">{t("clinicSettings.resources.currentTitle", "Current Resources")}</h3>

            {resourcesLoading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground py-2">
                <div className="animate-spin rounded-full h-4 w-4 border-2 border-border border-t-primary" />
                {t("clinicSettings.resources.loading", "Loading resources...")}
              </div>
            ) : resources.length === 0 ? (
              <div className="rounded-[4px] border border-border p-4 text-sm text-muted-foreground">
                {t("clinicSettings.resources.empty", "No resources yet. Add your first room or equipment item.")}
              </div>
            ) : (
              <div className="space-y-3">
                {resources.map((resource) => (
                  <div key={resource.id} className="rounded-[4px] border border-border p-3 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      <div>
                        <Label className="text-xs text-muted-foreground mb-1.5 block">
                          {t("clinicSettings.resources.fields.name", "Name")}
                        </Label>
                        <Input
                          value={resource.name}
                          onChange={(event) => updateResourceLocal(resource.id, { name: event.target.value })}
                          className={inputClass}
                        />
                      </div>
                      <div>
                        <Label className="text-xs text-muted-foreground mb-1.5 block">
                          {t("clinicSettings.resources.fields.type", "Type")}
                        </Label>
                        <Select
                          value={resource.resource_type}
                          onValueChange={(value) => updateResourceLocal(resource.id, { resource_type: value })}
                        >
                          <SelectTrigger className={selectTriggerClass}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="rounded-[4px]">
                            {resourceTypeOptions.map((resourceTypeOption) => (
                              <SelectItem key={resourceTypeOption.value} value={resourceTypeOption.value} className="rounded-[2px]">
                                {resourceTypeOption.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <Label className="text-xs text-muted-foreground mb-1.5 block">
                          {t("clinicSettings.resources.fields.capacity", "Capacity")}
                        </Label>
                        <Input
                          type="number"
                          min="1"
                          value={resource.capacity}
                          onChange={(event) => updateResourceLocal(resource.id, { capacity: parseInt(event.target.value, 10) || 1 })}
                          className={inputClass}
                        />
                      </div>
                      <div className="flex items-end">
                        <div className="w-full h-9 px-3 rounded-[4px] border border-border/60 flex items-center justify-between">
                          <span className="text-xs text-muted-foreground">
                            {t("clinicSettings.resources.fields.active", "Active")}
                          </span>
                          <Switch
                            checked={resource.is_active}
                            onCheckedChange={(checked) => updateResourceLocal(resource.id, { is_active: checked })}
                            className="data-[state=checked]:bg-foreground"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-3">
                      <Input
                        value={resource.notes || ""}
                        onChange={(event) => updateResourceLocal(resource.id, { notes: event.target.value || null })}
                        placeholder={t("clinicSettings.resources.placeholders.optionalNotes", "Optional notes")}
                        className={inputClass}
                      />
                      <Button
                        size="sm"
                        onClick={() => handleSaveResource(resource.id)}
                        disabled={resourceSavingId === resource.id || !canManageSettings}
                        className="rounded-[4px] bg-foreground text-background hover:bg-foreground/90"
                      >
                        <Save className="w-4 h-4 mr-2" />
                        {resourceSavingId === resource.id
                          ? t("clinicSettings.resources.actions.saving", "Saving...")
                          : t("clinicSettings.resources.actions.save", "Save")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleDeleteResource(resource.id)}
                        disabled={resourceSavingId === resource.id || !canManageSettings}
                        className="rounded-[4px] text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="w-4 h-4 mr-2" />
                        {t("clinicSettings.resources.actions.delete", "Delete")}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <AlertDialog
            open={resourcePendingDeleteId !== null}
            onOpenChange={(open) => {
              if (!open && resourceSavingId !== resourcePendingDeleteId) {
                setResourcePendingDeleteId(null);
              }
            }}
          >
            <AlertDialogContent className="rounded-[4px]">
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t("clinicSettings.resources.deleteDialog.title", "Delete Resource")}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {t(
                    "clinicSettings.resources.deleteDialog.description",
                    "Delete {{name}}? This action cannot be undone.",
                    {
                      name: pendingDeleteResource?.name
                        ?? t("clinicSettings.resources.deleteDialog.resourceFallback", "this resource"),
                    }
                  )}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel className="rounded-[4px]">
                  {t("clinicSettings.resources.deleteDialog.cancel", "Cancel")}
                </AlertDialogCancel>
                <AlertDialogAction
                  className="rounded-[4px] bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  onClick={(event) => {
                    event.preventDefault();
                    void confirmDeleteResource();
                  }}
                  disabled={
                    !canManageSettings
                    || (resourcePendingDeleteId !== null && resourceSavingId === resourcePendingDeleteId)
                  }
                >
                  {resourcePendingDeleteId !== null && resourceSavingId === resourcePendingDeleteId
                    ? t("clinicSettings.resources.actions.deleting", "Deleting...")
                    : t("clinicSettings.resources.deleteDialog.confirm", "Delete resource")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </fieldset>
      )}

      {/* PAYMENT */}
      {activeTab === "payment" && (
        <fieldset
          disabled={isReadOnlySettings}
          className={cn("space-y-5", isReadOnlySettings && "pointer-events-none")}
        >
          <div className="space-y-3">
            {[
              { key: 'cash', label: 'Cash', description: 'Accept cash payments' },
              { key: 'card', label: 'Credit/Debit Card', description: 'Accept card payments' },
              { key: 'insurance', label: 'Insurance', description: 'Accept insurance coverage' },
              { key: 'online', label: 'Online Payment', description: 'Accept online/digital payments' },
            ].map((method) => (
              <div key={method.key} className="flex items-center justify-between py-1.5">
                <div>
                  <p className="text-sm font-medium">{method.label}</p>
                  <p className="text-xs text-muted-foreground">{method.description}</p>
                </div>
                <Switch
                  checked={paymentMethods[method.key as keyof PaymentMethods]}
                  onCheckedChange={(checked) => setPaymentMethods({ ...paymentMethods, [method.key]: checked })}
                  className="data-[state=checked]:bg-foreground"
                />
              </div>
            ))}
          </div>

          <Button onClick={handleSaveSchedule} disabled={saving || !canManageSettings} size="sm" className="rounded-[4px] bg-foreground text-background hover:bg-foreground/90">
            <Save className="w-4 h-4 mr-2" />
            {saving ? "Saving..." : "Save Payments"}
          </Button>
        </fieldset>
      )}
    </div>
  );
}
