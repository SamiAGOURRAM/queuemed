/**
 * Staff invitation domain type (transport-agnostic).
 */
export interface Invitation {
  id: string;
  clinicId: string;
  fullName: string;
  email?: string;
  phoneNumber?: string;
  role: string;
  status: string;
  invitationToken: string;
  expiresAt: Date;
  acceptedAt?: Date;
  invitedBy: string;
  createdAt: Date;
  updatedAt: Date;
  clinic?: {
    name: string;
    specialty: string;
  };
}

/** Fields to create + deliver a staff invitation. */
export interface SendInvitationInput {
  clinicId: string;
  email: string;
  fullName: string;
  role: string;
}
