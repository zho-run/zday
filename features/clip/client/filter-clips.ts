import { type Clip, linkOf, titleOf } from "../define.ts";

export interface ClipFilter {
  kind: "all" | "link" | "text";
  /** 空格隔开的几个词要全部出现，不分大小写。 */
  query: string;
}

export function filterClips(clips: readonly Clip[], { kind, query }: ClipFilter): Clip[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return clips.filter((clip) => {
    if (kind !== "all" && (linkOf(clip.text) !== null) !== (kind === "link")) return false;
    const searched = `${clip.text}\n${titleOf(clip) ?? ""}`.toLowerCase();
    return words.every((word) => searched.includes(word));
  });
}
