import { ConnectionCard } from "./settings/ConnectionCard.tsx";
import { DesktopCard } from "./settings/DesktopCard.tsx";
import { ServerCard } from "./settings/ServerCard.tsx";
import { SyncCard } from "./settings/SyncCard.tsx";

export function SettingsPage() {
  return (
    <div className="settings">
      <SyncCard />
      <ConnectionCard />
      <ServerCard />
      <DesktopCard />
    </div>
  );
}
