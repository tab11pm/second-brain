const ONBOARDED_KEY = "sb-onboarded";

// Blocked storage counts as "not onboarded": the user is sent through first run again.
export function isOnboarded(): boolean {
  try {
    return localStorage.getItem(ONBOARDED_KEY) === "1";
  } catch {
    return false;
  }
}

export function markOnboarded(): void {
  try {
    localStorage.setItem(ONBOARDED_KEY, "1");
  } catch {
    // Blocked storage: the route guard sends the user back to first run.
  }
}
