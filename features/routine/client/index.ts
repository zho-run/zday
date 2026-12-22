import type { FeatureClient } from "#foundation/client/feature-client.ts";
import { NewRoutinePage } from "./NewRoutinePage.tsx";
import { RoutineBlock } from "./RoutineBlock.tsx";
import { RoutineListPage } from "./RoutineListPage.tsx";
import { RoutinePage } from "./RoutinePage.tsx";
import "./routine.css";
import { searchRoutines } from "./search-routines.ts";

export const routineClient: FeatureClient = {
  id: "routine",
  pages: [
    { path: "/routine", title: "全部例行", inNav: false, Component: RoutineListPage },
    { path: "/routine/new", title: "加一条例行", inNav: false, Component: NewRoutinePage },
    { path: "/routine/:id", title: "例行", inNav: false, Component: RoutinePage },
  ],
  dayBlocks: [{ order: 20, Component: RoutineBlock }],
  search: searchRoutines,
};
