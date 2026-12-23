// A Share link's Room images. Reads rely on the 256-bit token alone.

import { createFileRoute } from "@tanstack/react-router"
import { db } from "@/db"
import { readSharedImage } from "@/features/collab/room-file-read"
import { roomFileHandlers } from "@/features/collab/room-file-route"
import { resolveRoomForToken } from "@/features/collab/room-token"

export const { getRoomFile, postRoomFile } = roomFileHandlers<{
  token: string
  fileId: string
}>({
  join: (request, params) =>
    resolveRoomForToken(db, params.token, request.headers),
  read: (request, params, withBytes) =>
    readSharedImage(db, params, request.headers, withBytes),
})

export const Route = createFileRoute("/api/rooms/$token/files/$fileId")({
  server: {
    handlers: {
      GET: getRoomFile,
      POST: postRoomFile,
    },
  },
})
