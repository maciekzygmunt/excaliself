import type { LibraryItem } from "@excalidraw/excalidraw/types"
import { sql } from "drizzle-orm"
import {
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core"
import type { SpaceIcon, SpacePermission } from "@/features/spaces/space-ids"

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("emailVerified").default(false),
  // "" when unset. better-auth's cookie cache rejects a null name.
  name: text("name").notNull(),
  image: text("image"),
  role: text("role", { enum: ["admin", "user"] })
    .notNull()
    .default("user"),
  createdAt: timestamp("createdAt")
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: timestamp("updatedAt")
    .notNull()
    .$defaultFn(() => new Date()),
})

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expiresAt").notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ipAddress"),
    userAgent: text("userAgent"),
    createdAt: timestamp("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: timestamp("updatedAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    byUser: index("sessions_user").on(table.userId),
  }),
)

export const accounts = pgTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: text("accountId").notNull(),
    providerId: text("providerId").notNull(),
    accessToken: text("accessToken"),
    refreshToken: text("refreshToken"),
    accessTokenExpiresAt: timestamp("accessTokenExpiresAt"),
    refreshTokenExpiresAt: timestamp("refreshTokenExpiresAt"),
    scope: text("scope"),
    password: text("password"),
    idToken: text("idToken"),
    createdAt: timestamp("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: timestamp("updatedAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    byUser: index("accounts_user").on(table.userId, table.providerId),
  }),
)

export const verifications = pgTable("verifications", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  createdAt: timestamp("createdAt")
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: timestamp("updatedAt")
    .notNull()
    .$defaultFn(() => new Date()),
})

export const invites = pgTable(
  "invites",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    invitedBy: text("invitedBy")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    usedBy: text("usedBy").references(() => users.id, { onDelete: "set null" }),
    usedAt: timestamp("usedAt"),
    expiresAt: timestamp("expiresAt").notNull(),
    // The shared spaces the invitee joins. Null: Team, like any new member.
    spaceIds: jsonb("spaceIds").$type<string[]>(),
    // What the invitee may do in the space they join.
    permission: text("permission")
      .$type<SpacePermission>()
      .notNull()
      .default("edit"),
    // Who the link is for: a note for admins, never shown before sign-in.
    label: text("label"),
    createdAt: timestamp("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    pendingByExpiry: index("invites_pending_expiry")
      .on(table.expiresAt)
      .where(sql`${table.usedAt} is null`),
  }),
)

// Personal access tokens: what a member's AI client signs in to the MCP
// endpoint with. Only a hash is kept; the token itself is shown once.
export const accessTokens = pgTable(
  "access_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("tokenHash").notNull().unique(),
    // The token's first characters, so a member can tell tokens apart.
    start: text("start").notNull(),
    // The Spaces it is limited to, "private" included. Null: all the member's.
    spaceIds: jsonb("spaceIds").$type<string[]>(),
    lastUsedAt: timestamp("lastUsedAt"),
    createdAt: timestamp("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    byUser: index("access_tokens_user").on(table.userId),
  }),
)

// OAuth clients an MCP client such as Claude.ai registered for itself
// (Dynamic Client Registration). All public: PKCE stands in for a secret.
export const oauthClients = pgTable(
  "oauth_clients",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    redirectUris: jsonb("redirectUris").$type<string[]>().notNull(),
    createdAt: timestamp("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    byAge: index("oauth_clients_created").on(table.createdAt),
  }),
)

// One member's consent to one OAuth client. It holds a one-time code until
// the client trades it for tokens, then the current access and refresh token.
// Only hashes are kept. Deleting the row (or the member) ends the grant.
export const oauthGrants = pgTable(
  "oauth_grants",
  {
    id: text("id").primaryKey(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clientId: text("clientId")
      .notNull()
      .references(() => oauthClients.id, { onDelete: "cascade" }),
    redirectUri: text("redirectUri").notNull(),
    codeHash: text("codeHash").unique(),
    codeChallenge: text("codeChallenge").notNull(),
    codeExpiresAt: timestamp("codeExpiresAt").notNull(),
    accessTokenHash: text("accessTokenHash").unique(),
    accessTokenExpiresAt: timestamp("accessTokenExpiresAt"),
    refreshTokenHash: text("refreshTokenHash").unique(),
    // The Spaces it is limited to, "private" included. Null: all the member's.
    spaceIds: jsonb("spaceIds").$type<string[]>(),
    lastUsedAt: timestamp("lastUsedAt"),
    createdAt: timestamp("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    byClient: index("oauth_grants_client").on(table.clientId),
    byUser: index("oauth_grants_user").on(table.userId),
    untradedByExpiry: index("oauth_grants_untraded_expiry")
      .on(table.codeExpiresAt)
      .where(sql`${table.refreshTokenHash} is null`),
  }),
)

// Admin-generated password-reset links (issue #68) — the product's only
// reset flow, shared out-of-band. Same single-use token model as invites,
// but targeted at a user and short-lived (24 h).
export const passwordResets = pgTable(
  "password_resets",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdBy: text("createdBy").references(() => users.id, {
      onDelete: "set null",
    }),
    usedAt: timestamp("usedAt"),
    expiresAt: timestamp("expiresAt").notNull(),
    createdAt: timestamp("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    // At most one unused reset per user, enforced by the database — the
    // upsert in createPasswordReset targets this index so concurrent
    // generations serialize instead of leaving two live links.
    onePendingPerUser: uniqueIndex("password_resets_one_pending_per_user")
      .on(table.userId)
      .where(sql`${table.usedAt} is null`),
  }),
)

// Where a drawing or folder lives: see features/spaces/space-ids.ts. Who may
// see a row is decided in features/spaces/access.ts.
export {
  PRIVATE_SPACE,
  type Space,
  type SpacePermission,
  TEAM_SPACE,
} from "@/features/spaces/space-ids"

// The shared spaces an admin made. Team is the row with id "team"; its name
// is null until an admin renames it, and the UI then shows "Team" translated.
export const spaces = pgTable(
  "spaces",
  {
    id: text("id").primaryKey(),
    name: text("name"),
    // A SpaceIcon key. Null: the default icon (see components/space-icon.tsx).
    icon: text("icon").$type<SpaceIcon>(),
    createdAt: timestamp("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    namedUnlessTeam: check(
      "spaces_named_unless_team",
      sql`${table.id} = 'team' OR ${table.name} IS NOT NULL`,
    ),
  }),
)

// A row means "this member sees everything in this space", and edits it too
// unless `permission` is "view".
export const spaceMembers = pgTable(
  "space_members",
  {
    spaceId: text("spaceId")
      .notNull()
      .references(() => spaces.id, { onDelete: "cascade" }),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    permission: text("permission")
      .$type<SpacePermission>()
      .notNull()
      .default("edit"),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.spaceId, table.userId] }),
    byUser: index("space_members_user").on(table.userId),
  }),
)

export const folders = pgTable(
  "folders",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    space: text("space").notNull().default("private"),
    // Null once the creator is deleted; only shared rows outlive them.
    createdBy: text("createdBy").references(() => users.id, {
      onDelete: "set null",
    }),
    parentId: text("parentId"),
    // The Excalidraw+ collection this folder was imported from, so a second
    // import reuses it.
    excalidrawPlusId: text("excalidrawPlusId"),
    // Soft delete: set means "in trash". trashRootId records the trash unit —
    // the id of the folder/drawing whose trashing swept this row along — so a
    // whole subtree can be restored as one unit while each row's trashed
    // state stays individually knowable.
    deletedAt: timestamp("deletedAt"),
    trashRootId: text("trashRootId"),
    deletedBy: text("deletedBy").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: timestamp("updatedAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    liveByOwner: index("folders_live_owner")
      .on(table.space, table.createdBy)
      .where(sql`${table.deletedAt} is null`),
    byParent: index("folders_parent")
      .on(table.parentId)
      .where(sql`${table.parentId} is not null`),
    trashed: index("folders_trashed")
      .on(table.deletedAt)
      .where(sql`${table.deletedAt} is not null`),
    byTrashRoot: index("folders_trash_root")
      .on(table.trashRootId)
      .where(sql`${table.trashRootId} is not null`),
    byPlusId: index("folders_plus_id")
      .on(table.excalidrawPlusId)
      .where(sql`${table.excalidrawPlusId} is not null`),
    parentReference: foreignKey({
      columns: [table.parentId],
      foreignColumns: [table.id],
    }).onDelete("cascade"),
    creatorUnlessShared: check(
      "folders_creator_unless_shared",
      sql`${table.space} <> 'private' OR ${table.createdBy} IS NOT NULL`,
    ),
  }),
)

export const drawings = pgTable(
  "drawings",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    data: text("data").notNull().default("{}"),
    // The scene's text, derived on every write so lists can search without
    // shipping scenes.
    searchText: text("searchText").notNull().default(""),
    folderId: text("folderId").references(() => folders.id, {
      onDelete: "cascade",
    }),
    // The Excalidraw+ scene this drawing was imported from, so a second
    // import skips it.
    excalidrawPlusId: text("excalidrawPlusId"),
    space: text("space").notNull().default("private"),
    // See folders.createdBy.
    createdBy: text("createdBy").references(() => users.id, {
      onDelete: "set null",
    }),
    // Soft delete — see folders.deletedAt/trashRootId for the model.
    deletedAt: timestamp("deletedAt"),
    trashRootId: text("trashRootId"),
    deletedBy: text("deletedBy").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: timestamp("updatedAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    // nullsFirst matches a plain ORDER BY ... DESC, so the index can serve it.
    liveByOwner: index("drawings_live_owner")
      .on(table.space, table.createdBy, table.updatedAt.desc().nullsFirst())
      .where(sql`${table.deletedAt} is null`),
    byFolder: index("drawings_folder")
      .on(table.folderId)
      .where(sql`${table.folderId} is not null`),
    trashed: index("drawings_trashed")
      .on(table.deletedAt)
      .where(sql`${table.deletedAt} is not null`),
    byTrashRoot: index("drawings_trash_root")
      .on(table.trashRootId)
      .where(sql`${table.trashRootId} is not null`),
    byPlusId: index("drawings_plus_id")
      .on(table.excalidrawPlusId)
      .where(sql`${table.excalidrawPlusId} is not null`),
    creatorUnlessShared: check(
      "drawings_creator_unless_shared",
      sql`${table.space} <> 'private' OR ${table.createdBy} IS NOT NULL`,
    ),
  }),
)

// Per-member stars; a row means "starred by this member".
export const stars = pgTable(
  "stars",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    drawingId: text("drawingId")
      .notNull()
      .references(() => drawings.id, { onDelete: "cascade" }),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.drawingId] }),
    byDrawing: index("stars_drawing").on(table.drawingId),
  }),
)

// A drawing is shared iff it has a row here; at most one link per drawing.
export const shares = pgTable(
  "shares",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    drawingId: text("drawingId")
      .notNull()
      .references(() => drawings.id, { onDelete: "cascade" }),
    audience: text("audience", { enum: ["members", "anyone"] })
      .notNull()
      .default("members"),
    // What the link lets its visitors do to the scene.
    permission: text("permission", { enum: ["edit", "view"] })
      .notNull()
      .default("edit"),
    createdAt: timestamp("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    oneLinkPerDrawing: uniqueIndex("shares_one_link_per_drawing").on(
      table.drawingId,
    ),
  }),
)

// A members link dropped by a move to Team. Not a share: it only sends
// signed-in members on to the drawing.
export const shareRedirects = pgTable(
  "share_redirects",
  {
    token: text("token").primaryKey(),
    drawingId: text("drawingId")
      .notNull()
      .references(() => drawings.id, { onDelete: "cascade" }),
  },
  (table) => ({
    byDrawing: index("share_redirects_drawing").on(table.drawingId),
  }),
)

// node-postgres reads bytea as a Buffer, PGlite as a plain Uint8Array; wrap
// the latter (no copy) so callers always get a Buffer.
const bytea = customType<{ data: Buffer; driverData: Uint8Array }>({
  dataType: () => "bytea",
  fromDriver: (value) =>
    Buffer.from(value.buffer, value.byteOffset, value.byteLength),
})

export const drawingFiles = pgTable(
  "drawing_files",
  {
    id: text("id").primaryKey(),
    drawingId: text("drawingId")
      .notNull()
      .references(() => drawings.id, { onDelete: "cascade" }),
    fileId: text("fileId").notNull(),
    mimeType: text("mimeType").notNull(),
    bytes: bytea("bytes").notNull(),
    createdAt: timestamp("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    oneRowPerFile: uniqueIndex("drawing_files_one_row_per_file").on(
      table.drawingId,
      table.fileId,
    ),
  }),
)

// The team library: the Library panel's items, one set for the instance.
// `item` is Excalidraw's LibraryItem as is; newest (highest seq) first.
export const libraryItems = pgTable("library_items", {
  id: text("id").primaryKey(),
  item: jsonb("item").$type<LibraryItem>().notNull(),
  seq: integer("seq").generatedAlwaysAsIdentity().notNull(),
})

// The last update check: one row, or none before the first check.
export const updateCheck = pgTable(
  "update_check",
  {
    id: integer("id").primaryKey().default(1),
    // UTC day
    checkedOn: date("checked_on").notNull(),
    latestVersion: text("latest_version"),
  },
  (table) => [check("update_check_one_row", sql`${table.id} = 1`)],
)

// A comment thread pinned to one spot on a drawing. Never part of the scene.
// The pin sits at (x, y), or, with elementId set, at (offsetX, offsetY) as a
// fraction of that element's box; (x, y) is then where it was made.
export const commentThreads = pgTable(
  "comment_threads",
  {
    id: text("id").primaryKey(),
    drawingId: text("drawingId")
      .notNull()
      .references(() => drawings.id, { onDelete: "cascade" }),
    createdBy: text("createdBy").references(() => users.id, {
      onDelete: "set null",
    }),
    x: doublePrecision("x").notNull(),
    y: doublePrecision("y").notNull(),
    elementId: text("elementId"),
    offsetX: doublePrecision("offsetX"),
    offsetY: doublePrecision("offsetY"),
    resolvedAt: timestamp("resolvedAt"),
    resolvedBy: text("resolvedBy").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    lastActivityAt: timestamp("lastActivityAt")
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    byDrawing: index("comment_threads_drawing").on(
      table.drawingId,
      table.createdAt,
    ),
    openByDrawing: index("comment_threads_open")
      .on(table.drawingId)
      .where(sql`${table.resolvedAt} is null`),
    elementAnchor: check(
      "comment_threads_element_anchor",
      sql`(${table.elementId} is null) = (${table.offsetX} is null) and (${table.elementId} is null) = (${table.offsetY} is null)`,
    ),
  }),
)

// One message in a thread. A thread's first comment opens it.
export const comments = pgTable(
  "comments",
  {
    id: text("id").primaryKey(),
    threadId: text("threadId")
      .notNull()
      .references(() => commentThreads.id, { onDelete: "cascade" }),
    authorId: text("authorId").references(() => users.id, {
      onDelete: "set null",
    }),
    // The AI client's name when written over MCP.
    via: text("via"),
    body: text("body").notNull(),
    createdAt: timestamp("createdAt")
      .notNull()
      .$defaultFn(() => new Date()),
    editedAt: timestamp("editedAt"),
  },
  (table) => ({
    byThread: index("comments_thread").on(table.threadId, table.createdAt),
  }),
)

// When a member last opened a thread, for its unread dot.
export const commentReads = pgTable(
  "comment_reads",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    threadId: text("threadId")
      .notNull()
      .references(() => commentThreads.id, { onDelete: "cascade" }),
    readAt: timestamp("readAt").notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.threadId] }),
    // Deleting a thread deletes its reads.
    byThread: index("comment_reads_thread").on(table.threadId),
  }),
)
