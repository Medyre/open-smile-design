/**
 * The editor's store: what the windows of one design share with it, given once by `App` (`EditorContext`) and read
 * with `useEditor()`. A window reads the plan and writes through `push` or the named edits (`useDesignEdits`); what
 * only one window needs comes as its own props.
 */
import { createContext, useContext, type Dispatch, type SetStateAction } from "react";
import type { EditScope } from "../core/view";
import type { History } from "./history";
import type { EditorCore, useDesignEdits } from "./useDesignEdits";

/** The windows over the scene: at most one is open. */
export type Panel = "photo-analysis" | "scope" | "proportions" | "tooth" | "designs" | "scan" | "alignment"
  | "library" | "user-library" | "stl" | "waxup" | "export" | null;

export type Editor = EditorCore & {
  readonly history: History;
  readonly setPanel: Dispatch<SetStateAction<Panel>>;
  /** One scope reaches every way of changing a tooth: the tooth alone by default, its pair or a group when chosen. */
  readonly setScope: (scope: EditScope) => void;
  readonly edits: ReturnType<typeof useDesignEdits>;
};

export const EditorContext = createContext<Editor | null>(null);

export function useEditor(): Editor {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("useEditor is used outside the editor");
  return editor;
}
