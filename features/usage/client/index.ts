import type { FeatureClient } from "#foundation/client/feature-client.ts";
import { UsageCard } from "./UsageCard.tsx";

export const usageClient: FeatureClient = { id: "usage", SettingsBlock: UsageCard };
