// What each MCP tool is and takes. Built once: a server is made per request,
// and building these schemas each time cost more than most tools' work.

import { z } from "zod"
import { MAX_DRAWING_IMAGE_BYTES } from "@/features/collab/room-files"
import {
  MAX_ROOM_ELEMENTS,
  MAX_ROOM_SCENE_BYTES,
} from "@/features/collab/room-session"
import {
  MAX_LIBRARY_BYTES,
  MAX_LIBRARY_ITEM_BYTES,
} from "@/features/library/limits"
import { TRASH_RETENTION_DAYS } from "@/features/trash/retention"
import { MAX_SCENE_BYTES } from "./export/scene-file"
import { elementChange } from "./scene/edit"
import { embedPlacements, flowGuide } from "./scene/embeds"
import { imagePlacement, MAX_IMAGE_BYTES } from "./scene/images"
import {
  coordinate,
  directions,
  drawingStyle,
  elementSkeleton,
  MAX_ELEMENTS,
} from "./scene/skeleton"

/** How long edit_drawing and get_drawing_edit wait for the member to decide. */
export const EDIT_WAIT_MS = 25_000

const SPACE_HELP =
  'A Space\'s id or name from list_spaces: "private" (only you), "team" (the instance\'s Team), or another shared Space you are in. An exact id wins over a name; a name shared by two Spaces is refused: pass the id.'

const space = z.string().min(1).describe(SPACE_HELP)

const libraryPlacements = z
  .array(z.object({ id: z.string().min(1), x: coordinate, y: coordinate }))
  .max(MAX_ELEMENTS)
  .default([])

const limit = (fallback: number) =>
  z
    .number()
    .int()
    .min(1)
    .max(200)
    .default(fallback)
    .describe(`Default ${fallback}.`)

/** What a new drawing is made of; create_drawing and preview_drawing share it. */
export const newDrawing = z.object({
  style: drawingStyle
    .optional()
    .describe(
      'Defaults for elements and Mermaid, including labels. Individual elements override them. For clean diagrams use {"roughness":0,"fontFamily":"normal","roundness":"sharp"}.',
    ),
  elements: z.array(elementSkeleton).max(MAX_ELEMENTS).optional(),
  embeds: embedPlacements,
  libraryItems: libraryPlacements,
  mermaid: z.string().max(50_000).optional().describe("A Mermaid flowchart."),
  direction: z
    .enum(directions)
    .optional()
    .describe(
      'Auto-layout flow: "TB" top to bottom (default), "LR" left to right, "BT", "RL". Default for Mermaid: its own header.',
    ),
})

const drawingId = z
  .string()
  .describe("A drawing id from list_drawings or search_drawings.")

/** What an edit asks for; edit_drawing and preview_drawing_edit share it. */
const editFields = {
  add: z.array(elementSkeleton).max(MAX_ELEMENTS).default([]),
  embeds: embedPlacements,
  images: z.array(imagePlacement).max(MAX_ELEMENTS).default([]),
  libraryItems: libraryPlacements,
  change: z.array(elementChange).max(MAX_ELEMENTS).default([]),
  remove: z
    .array(z.string())
    .max(MAX_ELEMENTS)
    .default([])
    .describe("Element ids from read_drawing."),
}

export const editInput = z.object({ id: drawingId, ...editFields })

const TO_SPACE_HELP = `The shared Space to move it to. ${SPACE_HELP} Without the confirm arguments nothing moves: you get a warning to show the member and the arguments that confirm the move.`

const CONFIRM_HELP =
  "Only after the member agreed to a move between Spaces: copy it from the preview's confirm arguments, which are valid together and unchanged only."

const commentBodyInput = z
  .string()
  .describe("Plain text, up to 2000 characters. No Markdown.")

export const toolDefinitions = {
  list_spaces: {
    title: "List spaces",
    description:
      'Lists the Spaces you can use, empty ones included: "private" (only you) first, then each shared Space you are in, whose members all see its drawings and folders. "permission" says whether you can "edit" there or only "view". Pass a Space\'s id or name wherever a tool takes a space.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true },
  },
  list_drawings: {
    title: "List drawings",
    description:
      "Lists the drawings you can see, most recently edited first, with their Space id (see list_spaces) and folder.",
    inputSchema: z.object({
      space: space.optional().describe(`Only this Space. ${SPACE_HELP}`),
      folderId: z
        .string()
        .optional()
        .describe("Only this folder (see list_folders)."),
      limit: limit(50),
    }),
    annotations: { readOnlyHint: true },
  },
  search_drawings: {
    title: "Search drawings",
    description:
      "Finds drawings whose name or text contains every word of the query, case-insensitive. Name matches come first; each result has a snippet of the text around the match.",
    inputSchema: z.object({
      query: z.string().trim().min(1).max(200),
      space: space.optional().describe(`Only this Space. ${SPACE_HELP}`),
      limit: limit(20),
    }),
    annotations: { readOnlyHint: true },
  },
  list_folders: {
    title: "List folders",
    description:
      "Lists the folders you can see, with their Space id (see list_spaces) and path.",
    inputSchema: z.object({
      space: space.optional().describe(`Only this Space. ${SPACE_HELP}`),
    }),
    annotations: { readOnlyHint: true },
  },
  read_drawing: {
    title: "Read drawing",
    description:
      "Describes a drawing with shapes, labels, connections, HTML screen titles and button destinations, positions and element ids for edit_drawing. Supply embedId to read just one HTML screen with its source, buttons (key and label) and links.",
    inputSchema: z.object({
      id: z
        .string()
        .describe("A drawing id from list_drawings or search_drawings."),
      embedId: z
        .string()
        .optional()
        .describe(
          "Return {html, buttons, links} for one HTML embed. Use buttons[].key as the button in edit_drawing links.",
        ),
    }),
    annotations: { readOnlyHint: true },
  },
  export_drawing: {
    title: "Export drawing as image",
    description: `Exports a drawing as an image file, as Excalidraw's "Export image" does, for documentation, a README, or slides. The file comes back attached: PNG as image content, SVG as an embedded resource. Clients that save attachments give you a file path to copy from.

"png" (default) is a bitmap that every client can show. "svg" stays sharp at any size and embeds the drawing's fonts, so it looks the same anywhere, even in an <img>.`,
    inputSchema: z.object({
      id: z
        .string()
        .describe("A drawing id from list_drawings or search_drawings."),
      format: z.enum(["png", "svg"]).default("png").describe('Default "png".'),
      darkMode: z
        .boolean()
        .default(false)
        .describe("Dark mode, as the canvas shows it. Default false."),
      background: z
        .boolean()
        .default(true)
        .describe(
          "Fill the canvas color behind the drawing. false gives a transparent background. Default true.",
        ),
      padding: z
        .number()
        .int()
        .min(0)
        .max(200)
        .default(10)
        .describe("Space around the drawing, in pixels. Default 10."),
      scale: z
        .number()
        .min(0.25)
        .max(4)
        .optional()
        .describe(
          "Size multiplier. Default 2 for PNG (sharp on high-density screens), 1 for SVG.",
        ),
    }),
    annotations: { readOnlyHint: true },
  },
  export_scene: {
    title: "Export drawing as .excalidraw file",
    description: `Exports a drawing as an .excalidraw file: the raw scene JSON that Excalidraw's "Save to file" writes, which Excalidraw and excalidraw.com open. The file comes back attached as an embedded resource; clients that save attachments give you a file path to copy from. To understand a drawing, use read_drawing instead.

Images are left out by default: their elements stay, but show as missing images. With includeImages they are embedded as base64, which can be large. Files over ${MAX_SCENE_BYTES / 1024 / 1024} MB are refused.`,
    inputSchema: z.object({
      id: z
        .string()
        .describe("A drawing id from list_drawings or search_drawings."),
      includeImages: z
        .boolean()
        .default(false)
        .describe("Embed the drawing's images. Default false."),
    }),
    annotations: { readOnlyHint: true },
  },
  preview_drawing: {
    title: "Preview a new drawing",
    description: `Preview the drawing content of create_drawing before choosing a name or destination. Returns a PNG of the result and its layout issues (overlapping elements, text that doesn't fit, arrows through unrelated shapes, HTML screens whose content overflows). Each issue names its elements by input position, e.g. elements[2] or embeds[0]. Look at the image, fix the input, and preview again until it reads well; then call create_drawing with that content and a name. Nothing is saved, so preview as often as you need.`,
    inputSchema: newDrawing,
    annotations: { readOnlyHint: true },
  },
  create_drawing: {
    title: "Create drawing",
    description: `Creates a NEW drawing from simple elements, clickable HTML screens, a Mermaid flowchart or Team library items. Returns its link, a PNG of the result with its layout issues, and, for named screens, a map from local ids to element ids. To change an existing drawing, use edit_drawing. Before creating, check the layout with preview_drawing (drawing content only, nothing saved), fix what it reports, and preview again.

${flowGuide}

Elements: shapes ("rectangle", "ellipse", "diamond") with an optional label; "text"; and "arrow" or "line" connectors that join shapes by id ("from", "to") or run between points ("start", "end"). Shapes and text without x/y are laid out automatically, in "direction", with arrows routed between them; labels wrap and shapes grow to fit. Auto-layout gives the cleanest diagrams: give x/y (top-left, pixels, y grows down) only for layouts a graph can't express, such as grids or timelines. Keep arrow labels to a few words; put detail in shape labels or a text note.

Mermaid: a "flowchart"/"graph" diagram, with node shapes, edge labels, dotted and thick edges, subgraphs (drawn as titled boxes), and node colors from "style id fill:#a5d8ff,stroke:#1971c2" lines (hex or named colors) (classDef and class are ignored). Other Mermaid diagram types are not supported. Simple elements and Mermaid are laid out together; arrows may join flowchart nodes by their Mermaid ids.

Library items: place copies of reusable Team library items, such as icons, UI mockup parts, or multi-element drawings. Get their ids and sizes with list_library_items; x/y position each copy's top-left corner. Library copies are not part of auto-layout. The ${MAX_ELEMENTS}-element limit includes Mermaid nodes, edges, and subgraphs and all copied library elements.

Colors: Excalidraw's palette reads best, e.g. backgrounds "#a5d8ff" (blue), "#b2f2bb" (green), "#ffec99" (yellow), "#ffc9c9" (red), "#d0bfff" (violet), "#e9ecef" (gray).`,
    inputSchema: z
      .object({
        name: z.string().trim().min(1).max(200),
        space: space
          .default("private")
          .describe(
            `Default "private". Ignored with folderId: a drawing takes its folder's Space. ${SPACE_HELP}`,
          ),
        folderId: z
          .string()
          .optional()
          .describe("Put it in this folder (see list_folders)."),
      })
      .extend(newDrawing.shape)
      .extend({
        feedback: z
          .boolean()
          .default(true)
          .describe(
            "Attach a PNG of the new drawing and its layout issues. Default true.",
          ),
      }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  import_scene: {
    title: "Import scene",
    description: `Creates a NEW drawing from an Excalidraw scene: the JSON of a .excalidraw file, as Excalidraw's "Save to file" writes it, with images inline in "files". Returns its link. To draw from a description instead, use create_drawing.

Up to ${MAX_ROOM_ELEMENTS.toLocaleString("en")} elements and ${MAX_ROOM_SCENE_BYTES / 1024 / 1024} MB of element JSON; images up to ${MAX_DRAWING_IMAGE_BYTES / 1024 / 1024} MB in all. The whole call must stay under 4 MB; send a large scene as JSON text, not an object. Images with no entry in "files" open as placeholders.`,
    inputSchema: z.object({
      // Some clients send JSON-looking text as an object. The meta makes
      // the schema say `additionalProperties: true`, not a bare `{}`.
      scene: z
        .union([
          z.string().min(1),
          z.looseObject({}).meta({ additionalProperties: true }),
        ])
        .describe(
          'The .excalidraw file: its JSON text, or that JSON as an object, with "elements", and "files" for images.',
        ),
      name: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .optional()
        .describe('Default "Untitled".'),
      space: space
        .default("private")
        .describe(
          `Default "private". Ignored with folderId: a drawing takes its folder's Space. ${SPACE_HELP}`,
        ),
      folderId: z
        .string()
        .optional()
        .describe("Put it in this folder (see list_folders)."),
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  list_library_items: {
    title: "List Team library items",
    description:
      "Lists reusable items in the Team library, newest first: name, element types, a text sample, and size in pixels (null for a malformed item). Items with images can't be placed. Use their ids with libraryItems in create_drawing or edit_drawing. For the next page, pass nextOffset as offset.",
    inputSchema: z.object({
      limit: limit(50),
      offset: z.number().int().nonnegative().default(0),
    }),
    annotations: { readOnlyHint: true },
  },
  preview_drawing_edit: {
    title: "Preview a drawing edit",
    description: `Shows what edit_drawing would propose, without proposing anything: a PNG of the drawing with the change, as the member would get it on Apply, and the layout issues the change brings (overlaps, text that doesn't fit, arrows through unrelated shapes, arrows left unattached, new elements in another style than the drawing, HTML screens whose content overflows). Issues name existing elements by id and new ones by input position, e.g. add[1]. Takes the same input as edit_drawing, without summary. Fix the input and preview again until it reads well, then call edit_drawing with it. Nothing is proposed or saved, and the member is not asked anything.`,
    inputSchema: editInput.extend({
      view: z
        .enum(["auto", "changes", "all"])
        .default("auto")
        .describe(
          '"changes": the area around the change. "all": the whole drawing. "auto" (default): the whole drawing unless it is too large to read, then the change.',
        ),
    }),
    annotations: { readOnlyHint: true },
  },
  import_library: {
    title: "Import into the Team library",
    description: `Adds the items of an Excalidraw library, the JSON of a .excalidrawlib file, to the Team library. Every team member sees them in their Library panel right away, and they stay there. Returns each item in file order with its status and the same fields as list_library_items. Place them by id with libraryItems in create_drawing or edit_drawing.

Each item can have up to ${MAX_ELEMENTS} native elements. If any item contains an image or cannot be placed, the error names the affected items. Invalid files add nothing.

Retrying the same file returns the same ids with status "existing". Items keep their file ids when available. If an id is missing or belongs to a different item, the new id is derived from the source id, name and elements. Existing items never change. Up to ${MAX_LIBRARY_ITEM_BYTES / 1024 / 1024} MB per item and ${MAX_LIBRARY_BYTES / 1024 / 1024} MB for the whole library. Keep the whole HTTP request under 4 MB. Send large libraries as JSON text to avoid the object complexity limit.`,
    inputSchema: z.object({
      // As import_scene: some clients send JSON-looking text as an object.
      library: z
        .union([
          z.string().min(1),
          z.looseObject({}).meta({ additionalProperties: true }),
        ])
        .describe(
          'The .excalidrawlib file: its JSON text, or that JSON as an object, with "libraryItems".',
        ),
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    },
  },
  edit_drawing: {
    title: "Propose a drawing edit",
    description: `Proposes a change to an existing drawing. Nothing changes until the member clicks Apply on the drawing in Excaliself, where they see a preview; this tool then reports "applied", "discarded", or "stale". It waits up to ${EDIT_WAIT_MS / 1000} seconds for that, then returns "pending": tell the member to open the link, and call get_drawing_edit later. Check the result first with preview_drawing_edit (omit summary, nothing proposed), fix what it reports, and preview again, so the member gets one clean proposal.

Read the drawing with read_drawing first, and refer to its elements by the [id …] it shows.
- add: new elements, in create_drawing's format. Arrows may join existing shapes by element id ("from", "to"). Give new shapes x/y next to the shapes they relate to (read_drawing gives positions); without x/y they are laid out beside the drawing.
- embeds: ${flowGuide} For existing screens, call read_drawing with embedId and use the exact returned button keys. A destination can also be an existing HTML screen's element id. Use change with an element id and html, links, x, y, width or height. Omit links to retain destinations for unique ids or unambiguous labels across HTML edits. Pass [] to clear them.
- images: pictures as data URLs (up to ${MAX_IMAGE_BYTES / 1024 / 1024} MB each, and the whole call under 4 MB), placed by their top-left corner. They sit below the elements in add, so arrows and text can point at them.
- libraryItems: place copies of Team library items. Get item ids and sizes with list_library_items; x/y position each copy's top-left corner. This accepts library item ids, not drawing ids.
- change: by element id. Shapes take label, x/y (move), width/height, colors, and strokeStyle; text takes text, x/y, and strokeColor; arrows take label, strokeColor, and strokeStyle. Arrows bound to a moved shape follow it. To attach an arrow to other shapes, remove it and add a new one.
- remove: element ids. A shape's label goes with it; arrows bound to it stay, unattached.`,
    inputSchema: z.object({
      id: drawingId,
      summary: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .describe(
          'One line the member reads before Apply, e.g. "Add a CDN in front of the API".',
        ),
      ...editFields,
    }),
    annotations: {
      readOnlyHint: false,
      // It writes nothing: only the member's Apply in Excaliself does.
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  get_drawing_edit: {
    title: "Check a drawing edit",
    description: `Reports whether the member applied an edit from edit_drawing. While it is still pending, waits up to ${EDIT_WAIT_MS / 1000} seconds for their decision.`,
    inputSchema: z.object({
      editId: z.string().describe("The editId edit_drawing returned."),
    }),
    annotations: { readOnlyHint: true },
  },
  create_folder: {
    title: "Create folder",
    description:
      "Creates a folder, at the top of a Space or inside another folder. Put drawings in it with create_drawing or move_drawing.",
    inputSchema: z.object({
      name: z.string().trim().min(1).max(200),
      space: space
        .default("private")
        .describe(
          `Default "private". Ignored with parentId: a folder takes its parent's Space. ${SPACE_HELP}`,
        ),
      parentId: z
        .string()
        .optional()
        .describe("Put it inside this folder (see list_folders)."),
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
    },
  },
  move_drawing: {
    title: "Move drawing",
    description:
      "Moves a drawing into a folder, or to the top of its Space. With toSpace, moves it to another shared Space in two calls: the first returns a warning and moves nothing, the second confirms it after the member agrees.",
    inputSchema: z.object({
      id: z
        .string()
        .describe("A drawing id from list_drawings or search_drawings."),
      // Optional, not nullable: some clients reject a ["string", "null"] type.
      folderId: z
        .string()
        .optional()
        .describe(
          "A folder id from list_folders, in the drawing's Space, or in toSpace when given. Leave it out for the top of the Space.",
        ),
      toSpace: z.string().min(1).optional().describe(TO_SPACE_HELP),
      confirmFromSpace: z.string().min(1).optional().describe(CONFIRM_HELP),
      receipt: z.string().min(1).optional().describe(CONFIRM_HELP),
    }),
    annotations: {
      readOnlyHint: false,
      // Per the MCP spec, false means additive only; a move rewrites folderId.
      destructiveHint: true,
      // A repeat still refreshes updatedAt, so the drawing jumps up the lists.
      idempotentHint: false,
    },
  },
  move_folder: {
    title: "Move folder to another Space",
    description:
      "Moves a folder, with its subfolders and every drawing in them, to another shared Space, in two calls: the first returns a warning and moves nothing, the second confirms it after the member agrees. To move a folder within its Space, the member drags it in Excaliself.",
    inputSchema: z.object({
      id: z.string().describe("A folder id from list_folders."),
      toSpace: z.string().min(1).describe(TO_SPACE_HELP),
      parentId: z
        .string()
        .optional()
        .describe(
          "Put it inside this folder of toSpace (see list_folders). Leave it out for the top of toSpace.",
        ),
      confirmFromSpace: z.string().min(1).optional().describe(CONFIRM_HELP),
      receipt: z.string().min(1).optional().describe(CONFIRM_HELP),
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
    },
  },
  trash_drawing: {
    title: "Move drawing to trash",
    description: `Moves one drawing to the trash. Members can restore it from Trash for ${TRASH_RETENTION_DAYS} days; after that it is deleted for good. In Team, every member loses it.`,
    inputSchema: z.object({
      id: z
        .string()
        .describe("A drawing id from list_drawings or search_drawings."),
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
    },
  },
  trash_folder: {
    title: "Move folder to trash",
    description: `Moves one folder to the trash, with its subfolders and every drawing in them. Members can restore it from Trash for ${TRASH_RETENTION_DAYS} days, as one unit; after that it is deleted for good. In Team, every member loses it.`,
    inputSchema: z.object({
      id: z.string().describe("A folder id from list_folders."),
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
    },
  },
  restore_drawing: {
    title: "Restore drawing",
    description:
      "Takes a drawing out of the trash, back to its folder. If that folder is gone, it lands in the nearest folder above it, or at the top level.",
    inputSchema: z.object({
      id: z.string().describe("The id of a trashed drawing."),
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    },
  },
  restore_folder: {
    title: "Restore folder",
    description:
      "Takes a folder out of the trash, with everything that was trashed with it. If its parent folder is gone, it lands in the nearest folder above it, or at the top level.",
    inputSchema: z.object({
      id: z.string().describe("The id of a trashed folder."),
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    },
  },
  list_comments: {
    title: "List comments",
    description:
      "Lists the comment threads pinned to a drawing, oldest first, with their comments. Each thread is pinned to an element (with its label, or deleted: true once the element is gone) or to a canvas point.",
    inputSchema: z.object({
      id: z
        .string()
        .describe("A drawing id from list_drawings or search_drawings."),
      includeResolved: z
        .boolean()
        .default(false)
        .describe("Also list resolved threads. Default false."),
    }),
    annotations: { readOnlyHint: true },
  },
  add_comment: {
    title: "Add comment",
    description:
      "Starts a comment thread on a drawing, pinned to an element (see read_drawing for ids) or, without one, to the top-left of the drawing. Every member who can see the drawing sees it at once.",
    inputSchema: z.object({
      id: z
        .string()
        .describe("A drawing id from list_drawings or search_drawings."),
      body: commentBodyInput,
      elementId: z
        .string()
        .optional()
        .describe("Pin the thread to this element."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  reply_to_comment: {
    title: "Reply to comment",
    description:
      "Adds a comment to an open thread. A resolved thread must be reopened first (resolve_comment with resolved: false).",
    inputSchema: z.object({
      threadId: z.string().describe("A threadId from list_comments."),
      body: commentBodyInput,
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  resolve_comment: {
    title: "Resolve comment",
    description:
      "Resolves a comment thread when what it asks for is done, or reopens it. Resolved threads are hidden on the canvas by default.",
    inputSchema: z.object({
      threadId: z.string().describe("A threadId from list_comments."),
      resolved: z
        .boolean()
        .default(true)
        .describe("false reopens the thread. Default true."),
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    },
  },
}
