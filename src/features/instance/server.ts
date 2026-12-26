"use server"

import { createServerFn } from "@tanstack/react-start"
import { count, isNull, sql } from "drizzle-orm"
import { db } from "@/db"
import { drawingFiles, drawings, users } from "@/db/schema"
import { env } from "@/env"
import { findNewVersion } from "@/features/instance/update-check"
import { adminMiddleware } from "@/middleware/admin"
import packageJson from "../../../package.json"

export const getInstanceStats = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(async () => {
    // Drawing count matches what users see (trash excluded); storage is the
    // physical bytes held, trash included — scene JSON and the embedded
    // images in drawing_files. octet_length reads a stored value's size from
    // its header, so neither sum loads the scenes or images.
    const [[userCount], [drawingStats], [fileStats], newVersion] =
      await Promise.all([
        db.select({ value: count() }).from(users),
        db
          .select({
            live: sql`count(*) filter (where ${isNull(drawings.deletedAt)})`.mapWith(
              Number,
            ),
            bytes:
              sql`coalesce(sum(octet_length(${drawings.data})), 0)`.mapWith(
                Number,
              ),
          })
          .from(drawings),
        db
          .select({
            bytes:
              sql`coalesce(sum(octet_length(${drawingFiles.bytes})), 0)`.mapWith(
                Number,
              ),
          })
          .from(drawingFiles),
        env.UPDATE_CHECK ? findNewVersion(db, packageJson.version) : null,
      ])

    return {
      version: packageJson.version,
      newVersion,
      userCount: userCount.value,
      drawingCount: drawingStats.live,
      storageBytes: drawingStats.bytes + fileStats.bytes,
    }
  })
