import { redirect } from "@tanstack/react-router"
import { createMiddleware } from "@tanstack/react-start"
import { db } from "@/db"
import { hasUsers } from "@/features/admin/has-users"

export const setupMiddleware = createMiddleware().server(async ({ next }) => {
  if (!(await hasUsers(db))) throw redirect({ to: "/setup" })
  return await next()
})
