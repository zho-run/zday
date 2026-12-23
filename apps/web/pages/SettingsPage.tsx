import type { Day } from "#core/day.ts";
import type { FeatureDefine } from "#core/feature-define.ts";
import type { FeatureClient } from "#foundation/client/feature-client.ts";
import { AppCard } from "../settings/AppCard.tsx";
import { ConnectionCard } from "../settings/ConnectionCard.tsx";
import { DesktopCard } from "../settings/DesktopCard.tsx";
import { ExportCard } from "../settings/ExportCard.tsx";
import { FeaturesCard } from "../settings/FeaturesCard.tsx";
import { ServerCard } from "../settings/ServerCard.tsx";
import { SyncCard } from "../settings/SyncCard.tsx";
import { TimeZoneCard } from "../settings/TimeZoneCard.tsx";
import { BlockBoundary } from "../shell/BlockBoundary.tsx";
import { type HiddenParts, isHidden } from "../shell/hidden-parts.ts";

interface Props {
  features: readonly FeatureClient[];
  defines: readonly FeatureDefine[];
  hidden: HiddenParts;
  today: Day;
}

export function SettingsPage({ features, defines, hidden, today }: Props) {
  return (
    <div className="settings">
      <SyncCard />
      <ConnectionCard />
      {features.map(
        ({ id, SettingsBlock }) =>
          SettingsBlock &&
          !isHidden(hidden, id) && (
            <BlockBoundary key={id}>
              <SettingsBlock />
            </BlockBoundary>
          ),
      )}
      <FeaturesCard defines={defines} hidden={hidden} today={today} />
      <TimeZoneCard />
      <ExportCard today={today} />
      <ServerCard />
      <DesktopCard />
      <AppCard />
    </div>
  );
}
