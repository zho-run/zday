import { ConnectionCard } from "./settings/ConnectionCard.tsx";
import { ServerCard } from "./settings/ServerCard.tsx";
import { SyncCard } from "./settings/SyncCard.tsx";

export function SettingsPage() {
  return (
    <div className="settings">
      <SyncCard />
      <ConnectionCard />
      <ServerCard />
    </div>
  );
}
