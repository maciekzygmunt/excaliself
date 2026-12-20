import { queryOptions } from "@tanstack/react-query"
import { getSignInOptions } from "./server"

export const signInOptionsQueryOptions = () =>
  queryOptions({
    queryKey: ["auth", "signInOptions"] as const,
    queryFn: () => getSignInOptions(),
  })
