import './i18n/config';
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";

// Initialize app-side event handlers. Queue-event → patient-notification
// dispatch now lives in core's NotificationReactor (wired in coreContainer when
// the ChannelRouter recipient resolver is supplied), so there is no web-side
// queue notification handler to initialize. The booking confirmation handler
// stays app-side.
import { initializeBookingNotificationHandler } from "./services/notification/handlers/BookingNotificationHandler";
import { waitTimeEstimationOrchestrator } from "./services/ml/WaitTimeEstimationOrchestrator";

initializeBookingNotificationHandler();
waitTimeEstimationOrchestrator.initialize();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
