// src/services/core/coreContainer.ts
//
// The web app's single composition root for @queuemed/core. Creating ONE
// container means one shared event bus and one notifier across the app, so
// core domain events (e.g. `appointment.booked` published by core's
// BookingService) can be observed by app-side handlers — the bridge that lets
// core react out to the web (notifications, etc.).
//
// The notifier is the web NotificationService (the production INotifier
// adapter), so any core service that calls `notifier.notify` delivers for real.
import { createServiceContainer } from '@queuemed/core';
import { supabase } from '@/integrations/supabase/client';
import { NotificationService } from '../notification/NotificationService';
import { ChannelRouter } from '../notification/channels/ChannelRouter';

export const coreContainer = createServiceContainer({
  supabaseClient: supabase,
  // The web INotifier delivery adapter (SMS/WhatsApp/email/push + persistence).
  notifier: new NotificationService(),
  // The web IRecipientResolver adapter (Supabase contact lookup). Supplying it
  // wires core's NotificationReactor onto the shared event bus, so queue domain
  // events produce patient notifications identically for the UI and the AI
  // agent — closing the agent-parity gap. Decision logic lives in core.
  recipientResolver: new ChannelRouter(),
});
