import { dispatch, errorText } from "./outbox.js";
import { liveDeps } from "./sync-db.js";

/** Push just-committed changes to the App DB now; the hourly sweep retries anything left. */
export async function kickDispatch(): Promise<void> {
  try {
    await dispatch(liveDeps(), { batch: 25, leaseSeconds: 60, budgetMs: 4000 });
  } catch (e) {
    console.warn("outbox kick failed; the hourly sweep will retry", errorText(e));
  }
}
