// A Drawing's images by its id. Every member who can see it reads them; only a
// shared Drawing's Room takes uploads here, as a solo canvas saves its own.

import { createFileRoute } from "@tanstack/react-router"
import { db } from "@/db"
import { resolveRoomForDrawing } from "@/features/collab/room-drawing"
import { readDrawingImage } from "@/features/collab/room-file-read"
import { roomFileHandlers } from "@/features/collab/room-file-route"

const { getRoomFile, postRoomFile } = roomFileHandlers<{
  id: string
  fileId: string
}>({
  join: (request, params) =>
    resolveRoomForDrawing(db, params.id, request.headers),
  read: (request, params, withBytes) =>
    readDrawingImage(db, params, request.headers, withBytes),
})

export const Route = createFileRoute("/api/drawings/$id/files/$fileId")({
  server: {
    handlers: {
      GET: getRoomFile,
      POST: postRoomFile,
    },
  },
})
