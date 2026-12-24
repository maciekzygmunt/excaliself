import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { m } from "@/paraglide/messages"
import { type AdminSpace, adminSpacesQueryOptions } from "./admin-queries"
import { setSpaceMember } from "./admin-server"

const mutationKey = ["admin", "spaces", "setMember"]

/**
 * Changes one member's access to a space at once. Quick changes in a row are
 * sent one after another, and the last one refetches what the server has.
 */
export function useSetSpaceMember() {
  const queryClient = useQueryClient()
  const { queryKey } = adminSpacesQueryOptions()
  return useMutation({
    mutationKey,
    mutationFn: setSpaceMember,
    scope: { id: mutationKey.join() },
    onMutate: async ({ data: { spaceId, userId, permission } }) => {
      await queryClient.cancelQueries({ queryKey })
      queryClient.setQueryData<AdminSpace[]>(queryKey, (spaces) =>
        spaces?.map((space) => {
          if (space.id !== spaceId) return space
          const others = space.members.filter((row) => row.userId !== userId)
          return {
            ...space,
            members: permission ? [...others, { userId, permission }] : others,
          }
        }),
      )
    },
    onError: () => toast.error(m.settings_members_access_failed()),
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey }) === 1)
        queryClient.invalidateQueries({ queryKey })
    },
  })
}
