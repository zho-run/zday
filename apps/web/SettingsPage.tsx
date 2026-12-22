import { ConnectionCard } from "./settings/ConnectionCard.tsx";
import { SyncCard } from "./settings/SyncCard.tsx";

export function SettingsPage() {
  return (
    <div className="settings">
      <SyncCard />
      <ConnectionCard />
    </div>
  );
}
