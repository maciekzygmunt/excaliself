// Comment engines for the app's server functions and the MCP tools. A member
// can read a drawing's comments iff they can see it (the Space rule), and
// write them only while it is not trashed.

import { randomUUID } from "node:crypto"
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import type { Db } from "@/db"
import {
  commentReads,
  comments,
  commentThreads,
  drawings,
  users,
} from "@/db/schema"
import { userDisplayName, userInitials } from "@/features/account/display-name"
import {
  type Actor,
  actorId,
  visibleLiveTo,
  visibleTo,
} from "@/features/spaces/access"
import { MAX_COMMENT_LENGTH } from "./limits"

/** Where a pin sits; see `commentThreads` in the schema. */
export type Anchor =
  | { x: number; y: number; elementId?: undefined }
  | {
      x: number
      y: number
      elementId: string
      offsetX: number
      offsetY: number
    }

type Person = { name: string; initials: string; image: string | null }

const REFUSALS = {
  empty: "Write a comment first.",
  "invalid-text": "Text cannot contain a null character (U+0000).",
  "too-long": `Comments can be up to ${MAX_COMMENT_LENGTH} characters.`,
  resolved: "Reopen this thread to reply.",
  "no-drawing": "Drawing not found",
  "no-comment": "Comment not found",
}

/**
 * A read or write the store refused. The message is English for MCP; the
 * app's server functions translate `reason` (see `server.ts`).
 */
export class CommentRefused extends Error {
  constructor(readonly reason: keyof typeof REFUSALS) {
    super(REFUSALS[reason])
  }
}

// PostgreSQL rejects NUL while binding parameters, even when the drawing
// would yield no rows. Check the final anchor too: it may come from scene JSON.
export function checkCommentText(...values: (string | undefined)[]) {
  if (values.some((value) => value?.includes("\0")))
    throw new CommentRefused("invalid-text")
}

/** The body as stored: trimmed, and checked against the limit. */
export function commentBody(body: string): string {
  const trimmed = body.trim()
  if (!trimmed) throw new CommentRefused("empty")
  if ([...trimmed].length > MAX_COMMENT_LENGTH)
    throw new CommentRefused("too-long")
  checkCommentText(trimmed)
  return trimmed
}

const person = (
  user: { name: string; email: string; image: string | null } | null,
): Person | null =>
  user && {
    name: userDisplayName(user),
    initials: userInitials(user),
    image: user.image,
  }

const userFields = { name: users.name, email: users.email, image: users.image }

/** A thread on an untrashed drawing `actor` can see. */
const writableThread = (
  db: Pick<Db, "select">,
  actor: Actor,
  threadId: string,
) =>
  db
    .select({
      drawingId: commentThreads.drawingId,
      resolvedAt: commentThreads.resolvedAt,
    })
    .from(commentThreads)
    .innerJoin(drawings, eq(drawings.id, commentThreads.drawingId))
    .where(and(eq(commentThreads.id, threadId), visibleLiveTo(drawings, actor)))

/** A comment `actor` wrote, on an untrashed drawing they can see. */
const ownComment = (db: Pick<Db, "select">, actor: Actor, commentId: string) =>
  db
    .select({
      threadId: commentThreads.id,
      drawingId: commentThreads.drawingId,
    })
    .from(comments)
    .innerJoin(commentThreads, eq(commentThreads.id, comments.threadId))
    .innerJoin(drawings, eq(drawings.id, commentThreads.drawingId))
    .where(
      and(
        eq(comments.id, commentId),
        eq(comments.authorId, actorId(actor)),
        visibleLiveTo(drawings, actor),
      ),
    )

/**
 * Every thread on a drawing, oldest first, each with its comments oldest
 * first. Trashed drawings too: their comments stay readable.
 */
export async function listThreads(
  db: Db,
  actor: Actor,
  drawingId: string,
  includeResolved = true,
) {
  const resolver = alias(users, "resolver")
  const matches = await db
    .select({
      thread: commentThreads,
      resolver: {
        name: resolver.name,
        email: resolver.email,
        image: resolver.image,
      },
      readAt: commentReads.readAt,
    })
    .from(drawings)
    .leftJoin(
      commentThreads,
      and(
        eq(commentThreads.drawingId, drawings.id),
        includeResolved ? undefined : isNull(commentThreads.resolvedAt),
      ),
    )
    .leftJoin(resolver, eq(resolver.id, commentThreads.resolvedBy))
    .leftJoin(
      commentReads,
      and(
        eq(commentReads.threadId, commentThreads.id),
        eq(commentReads.userId, actorId(actor)),
      ),
    )
    .where(and(eq(drawings.id, drawingId), visibleTo(drawings, actor)))
    .orderBy(asc(commentThreads.createdAt))
  // A visible drawing with no matching threads still yields one null thread.
  if (matches.length === 0) throw new CommentRefused("no-drawing")
  const threads = matches.filter(
    (row): row is typeof row & { thread: typeof commentThreads.$inferSelect } =>
      row.thread !== null,
  )
  if (threads.length === 0) return []

  const rows = await db
    .select({ comment: comments, author: userFields })
    .from(comments)
    .leftJoin(users, eq(users.id, comments.authorId))
    .where(
      inArray(
        comments.threadId,
        threads.map(({ thread }) => thread.id),
      ),
    )
    .orderBy(asc(comments.createdAt))

  const byThread = new Map<string, typeof rows>()
  for (const row of rows) {
    const own = byThread.get(row.comment.threadId)
    if (own) own.push(row)
    else byThread.set(row.comment.threadId, [row])
  }

  return threads.map(({ thread, resolver, readAt }) => {
    const own = byThread.get(thread.id) ?? []
    return {
      id: thread.id,
      x: thread.x,
      y: thread.y,
      elementId: thread.elementId,
      offsetX: thread.offsetX,
      offsetY: thread.offsetY,
      createdAt: thread.createdAt,
      lastActivityAt: thread.lastActivityAt,
      resolvedAt: thread.resolvedAt,
      resolvedBy: thread.resolvedAt ? person(resolver) : null,
      // New to the caller: written since they last opened it, by someone
      // else or by their AI client.
      unread: own.some(
        ({ comment }) =>
          (comment.authorId !== actorId(actor) || comment.via !== null) &&
          (!readAt || comment.createdAt > readAt),
      ),
      comments: own.map(({ comment, author }) => ({
        id: comment.id,
        author: person(author),
        mine: comment.authorId === actorId(actor),
        via: comment.via,
        body: comment.body,
        createdAt: comment.createdAt,
        editedAt: comment.editedAt,
      })),
    }
  })
}

export type CommentThread = Awaited<ReturnType<typeof listThreads>>[number]

/** Starts a thread with its first comment. Returns the thread id. */
export async function createThread(
  db: Db,
  actor: Actor,
  input: { drawingId: string; anchor: Anchor; body: string; via?: string },
): Promise<string> {
  const body = commentBody(input.body)
  const { anchor, drawingId } = input
  checkCommentText(drawingId, anchor.elementId, input.via)
  const element = anchor.elementId === undefined ? null : anchor
  const now = sql.param(new Date(), commentThreads.createdAt)

  // Only a visible, live drawing can yield a thread. Feed its RETURNING row
  // directly to the first comment so both inserts succeed or fail together.
  const thread = db.$with("thread").as(
    db
      .insert(commentThreads)
      .select(
        db
          .select({
            id: sql`${randomUUID()}`.as("id"),
            drawingId: drawings.id,
            createdBy: sql`${actorId(actor)}`.as("createdBy"),
            x: sql`${anchor.x}`.as("x"),
            y: sql`${anchor.y}`.as("y"),
            elementId: sql`${element?.elementId ?? null}`.as("elementId"),
            offsetX: sql`${element?.offsetX ?? null}`.as("offsetX"),
            offsetY: sql`${element?.offsetY ?? null}`.as("offsetY"),
            resolvedAt: sql`null`.as("resolvedAt"),
            resolvedBy: sql`null`.as("resolvedBy"),
            createdAt: sql`${now}`.as("createdAt"),
            lastActivityAt: sql`${now}`.as("lastActivityAt"),
          })
          .from(drawings)
          .where(
            and(eq(drawings.id, drawingId), visibleLiveTo(drawings, actor)),
          ),
      )
      .returning({
        id: commentThreads.id,
        createdBy: commentThreads.createdBy,
        createdAt: commentThreads.createdAt,
      }),
  )
  const [first] = await db
    .with(thread)
    .insert(comments)
    .select(
      db
        .select({
          id: sql`${randomUUID()}`.as("id"),
          threadId: thread.id,
          authorId: thread.createdBy,
          via: sql`${input.via ?? null}`.as("via"),
          body: sql`${body}`.as("body"),
          createdAt: thread.createdAt,
          editedAt: sql`null`.as("editedAt"),
        })
        .from(thread),
    )
    .returning({ threadId: comments.threadId })
  if (!first) throw new CommentRefused("no-drawing")
  return first.threadId
}

/** Adds a comment to an open thread. Like the writes below, returns its drawing's id. */
export async function addReply(
  db: Db,
  actor: Actor,
  input: { threadId: string; body: string; via?: string },
): Promise<string> {
  const body = commentBody(input.body)
  const { threadId } = input
  const now = new Date()
  return db.transaction(async (tx) => {
    // Holds the thread, so a resolve can't land between the check and the reply.
    const [thread] = await writableThread(tx, actor, threadId).for("update", {
      of: commentThreads,
    })
    if (!thread) throw new CommentRefused("no-comment")
    if (thread.resolvedAt) throw new CommentRefused("resolved")
    await tx.insert(comments).values({
      id: randomUUID(),
      threadId,
      authorId: actorId(actor),
      via: input.via ?? null,
      body,
      createdAt: now,
    })
    await tx
      .update(commentThreads)
      .set({ lastActivityAt: now })
      .where(eq(commentThreads.id, threadId))
    return thread.drawingId
  })
}

/** Resolves or reopens a thread. Any member who can see the drawing can. */
export async function setResolved(
  db: Db,
  actor: Actor,
  threadId: string,
  resolved: boolean,
): Promise<string> {
  const [thread] = await writableThread(db, actor, threadId)
  if (!thread) throw new CommentRefused("no-comment")
  const { drawingId } = thread
  await db
    .update(commentThreads)
    .set(
      resolved
        ? { resolvedAt: new Date(), resolvedBy: actorId(actor) }
        : { resolvedAt: null, resolvedBy: null },
    )
    // Resolving again keeps who resolved it first, and when.
    .where(
      and(
        eq(commentThreads.id, threadId),
        resolved ? isNull(commentThreads.resolvedAt) : undefined,
      ),
    )
  return drawingId
}

/** Changes the text of the caller's own comment. */
export async function editComment(
  db: Db,
  actor: Actor,
  commentId: string,
  body: string,
): Promise<string> {
  const text = commentBody(body)
  const [comment] = await ownComment(db, actor, commentId)
  if (!comment) throw new CommentRefused("no-comment")
  await db
    .update(comments)
    .set({ body: text, editedAt: new Date() })
    .where(eq(comments.id, commentId))
  return comment.drawingId
}

/** Deletes the caller's own comment, and its thread when it was the last. */
export async function deleteComment(
  db: Db,
  actor: Actor,
  commentId: string,
): Promise<string> {
  return db.transaction(async (tx) => {
    // Holds the thread: two last comments deleted at once must not leave an
    // empty one.
    const [comment] = await ownComment(tx, actor, commentId).for("update", {
      of: commentThreads,
    })
    if (!comment) throw new CommentRefused("no-comment")
    const { threadId, drawingId } = comment
    await tx.delete(comments).where(eq(comments.id, commentId))
    await tx
      .delete(commentThreads)
      .where(
        and(
          eq(commentThreads.id, threadId),
          sql`not exists (select 1 from ${comments} where ${comments.threadId} = ${threadId})`,
        ),
      )
    return drawingId
  })
}

/** Records that the caller has read a thread up to now. */
export async function markRead(
  db: Db,
  actor: Actor,
  threadId: string,
): Promise<string> {
  const [thread] = await db
    .select({ drawingId: commentThreads.drawingId })
    .from(commentThreads)
    .innerJoin(drawings, eq(drawings.id, commentThreads.drawingId))
    .where(and(eq(commentThreads.id, threadId), visibleTo(drawings, actor)))
  if (!thread) throw new CommentRefused("no-comment")
  const readAt = new Date()
  await db
    .insert(commentReads)
    .values({ userId: actorId(actor), threadId, readAt })
    .onConflictDoUpdate({
      target: [commentReads.userId, commentReads.threadId],
      set: { readAt },
    })
  return thread.drawingId
}

/** Select alongside a visible drawing. Bind its id because Drizzle can
 * strip the table qualifier from drawings.id in a single-table select. */
export function openThreadCount(drawingId: string) {
  return sql<number>`(
    select count(*)::int from ${commentThreads}
    where ${commentThreads.drawingId} = ${drawingId}
      and ${commentThreads.resolvedAt} is null
  )`
}
