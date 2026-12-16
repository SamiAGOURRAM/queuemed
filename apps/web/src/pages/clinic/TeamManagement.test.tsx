import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import TeamManagement from "./TeamManagement";

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn(),
  useClinicPermissions: vi.fn(),
  getStaffByClinic: vi.fn(),
  getProfiles: vi.fn(),
  getRoleChangeHistory: vi.fn(),
  sendInvitation: vi.fn(),
  getQueueAssignmentsByClinic: vi.fn(),
  replaceQueueAssignments: vi.fn(),
  updateStaff: vi.fn(),
  removeStaff: vi.fn(),
  addStaff: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: mocks.useAuth,
}));

vi.mock("@/hooks/useClinicPermissions", () => ({
  useClinicPermissions: mocks.useClinicPermissions,
}));

vi.mock("@/services/staff", () => ({
  staffService: {
    getStaffByClinic: mocks.getStaffByClinic,
    getQueueAssignmentsByClinic: mocks.getQueueAssignmentsByClinic,
    replaceQueueAssignments: mocks.replaceQueueAssignments,
    updateStaff: mocks.updateStaff,
    removeStaff: mocks.removeStaff,
    addStaff: mocks.addStaff,
  },
}));

vi.mock("@/services/invitation", () => ({
  invitationService: {
    sendInvitation: mocks.sendInvitation,
  },
}));

vi.mock("@/services/core/coreContainer", () => ({
  coreContainer: {
    profile: { getProfiles: mocks.getProfiles },
    audit: { getRoleChangeHistory: mocks.getRoleChangeHistory },
  },
}));

vi.mock("@/hooks/use-toast", () => ({
  toast: mocks.toast,
  useToast: () => ({ toast: mocks.toast }),
}));

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open?: boolean; children: React.ReactNode }) => {
    if (open === false) return null;
    return <div>{children}</div>;
  },
  DialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogDescription: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogFooter: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/components/ui/checkbox", () => ({
  Checkbox: ({ checked, onCheckedChange }: { checked?: boolean; onCheckedChange?: (checked: boolean) => void }) => (
    <input
      aria-label="provider-assignment"
      checked={Boolean(checked)}
      onChange={(event) => onCheckedChange?.(event.target.checked)}
      type="checkbox"
    />
  ),
}));

vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectItem: ({ children }: { children: React.ReactNode; value: string }) => <div>{children}</div>,
  SelectTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectValue: ({ placeholder }: { placeholder?: string }) => <span>{placeholder}</span>,
}));

// Build a camelCase StaffProfile-shaped record (only the fields the page reads).
const staff = (id: string, userId: string, role: string) => ({
  id, clinicId: "clinic-1", userId, role, isActive: true,
});

const profile = (userId: string, fullName: string, email: string) => ({
  userId, fullName, email, phoneNumber: null,
});

describe("TeamManagement queue assignments", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.useAuth.mockReturnValue({
      user: { id: "owner-user-1" },
    });

    mocks.useClinicPermissions.mockReturnValue({
      clinic: {
        id: "clinic-1",
        ownerId: "owner-user-1",
        settings: {},
      },
      loading: false,
      can: (permission: string) => ["manage_team", "manage_roles", "view_team"].includes(permission),
    });

    mocks.getStaffByClinic.mockResolvedValue([
      staff("staff-doc-1", "doctor-user-1", "doctor"),
      staff("staff-doc-2", "doctor-user-2", "doctor"),
      staff("staff-reception", "reception-user-1", "staff"),
    ]);

    mocks.getProfiles.mockResolvedValue(new Map([
      ["doctor-user-1", profile("doctor-user-1", "Dr. One", "doc1@clinic.test")],
      ["doctor-user-2", profile("doctor-user-2", "Dr. Two", "doc2@clinic.test")],
      ["reception-user-1", profile("reception-user-1", "Reception Staff", "staff@clinic.test")],
    ]));

    mocks.getRoleChangeHistory.mockResolvedValue([]);

    mocks.getQueueAssignmentsByClinic.mockResolvedValue({
      "staff-reception": ["staff-doc-1"],
    });

    mocks.replaceQueueAssignments.mockResolvedValue({
      staffId: "staff-reception",
      assignedStaffIds: ["staff-doc-2"],
    });
  });

  it("saves edited receptionist provider assignments", async () => {
    render(<TeamManagement />);

    await waitFor(() => {
      expect(mocks.getQueueAssignmentsByClinic).toHaveBeenCalledWith("clinic-1");
    });

    await userEvent.click(screen.getByRole("button", { name: "Set access" }));

    expect(await screen.findByText("Set Queue Access")).toBeInTheDocument();

    const checkboxes = screen.getAllByLabelText("provider-assignment");
    expect(checkboxes).toHaveLength(2);

    await userEvent.click(checkboxes[0]);
    await userEvent.click(checkboxes[1]);
    await userEvent.click(screen.getByRole("button", { name: /save queue access/i }));

    await waitFor(() => {
      expect(mocks.replaceQueueAssignments).toHaveBeenCalledWith("staff-reception", ["staff-doc-2"]);
    });

    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Queue assignments updated",
      })
    );
  });

  it("shows clinic owner as owner-first even with doctor clinical role", async () => {
    mocks.getStaffByClinic.mockResolvedValue([
      staff("staff-owner", "owner-user-1", "doctor"),
      staff("staff-doc-1", "doctor-user-1", "doctor"),
    ]);

    mocks.getProfiles.mockResolvedValue(new Map([
      ["owner-user-1", profile("owner-user-1", "Clinic Owner", "owner@clinic.test")],
      ["doctor-user-1", profile("doctor-user-1", "Dr. One", "doc1@clinic.test")],
    ]));

    mocks.getQueueAssignmentsByClinic.mockResolvedValue({});

    render(<TeamManagement />);

    expect(await screen.findByText("All clinic queues (Owner)")).toBeInTheDocument();
    expect(screen.getByText("Clinical role")).toBeInTheDocument();
    expect(screen.getAllByText("Clinic Owner").length).toBeGreaterThan(0);
  });
});
