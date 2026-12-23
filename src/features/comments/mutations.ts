import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { TAB_HEADER, TAB_ID } from "@/features/list-updates/protocol"
import { patchById } from "@/hooks/use-optimistic-list-mutation"
import { m } from "@/paraglide/messages"
import { commentThreadsQueryOptions } from "./queries"
import {
  deleteOwnComment,
  editOwnComment,
  markCommentThreadRead,
  replyToCommentThread,
  resolveCommentThread,
  startCommentThread,
} from "./server"

// The server skips this tab when it announces the change.
const headers = { [TAB_HEADER]: TAB_ID }

/** Every comment write refetches the drawing's threads once it settles. */
function useCommentMutation<Variables, Result>(
  drawingId: string,
  mutationFn: (variables: Variables) => Promise<Result>,
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onError: (error) =>
      toast.error(m.comments_save_failed(), { description: error.message }),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: commentThreadsQueryOptions(drawingId).queryKey,
      }),
  })
}

export const useStartThread = (drawingId: string) =>
  useCommentMutation(
    drawingId,
    (data: Parameters<typeof startCommentThread>[0]["data"]) =>
      startCommentThread({ data, headers }),
  )

export const useReply = (drawingId: string) =>
  useCommentMutation(drawingId, (data: { threadId: string; body: string }) =>
    replyToCommentThread({ data, headers }),
  )

export const useResolve = (drawingId: string) =>
  useCommentMutation(
    drawingId,
    (data: { threadId: string; resolved: boolean }) =>
      resolveCommentThread({ data, headers }),
  )

export const useEditComment = (drawingId: string) =>
  useCommentMutation(drawingId, (data: { commentId: string; body: string }) =>
    editOwnComment({ data, headers }),
  )

export const useDeleteComment = (drawingId: string) =>
  useCommentMutation(drawingId, (commentId: string) =>
    deleteOwnComment({ data: commentId, headers }),
  )

/**
 * Clears the dot at once, with no refetch of its own. Quiet, and with no
 * rollback: the open thread would mark itself again, in a loop while the
 * server fails.
 */
export function useMarkRead(drawingId: string) {
  const queryClient = useQueryClient()
  const { queryKey } = commentThreadsQueryOptions(drawingId)
  return useMutation({
    mutationFn: (threadId: string) =>
      markCommentThreadRead({ data: threadId, headers }),
    onMutate: async (threadId) => {
      // A refetch already under way would bring the dot back: run it after.
      const refetching = queryClient.isFetching({ queryKey }) > 0
      await queryClient.cancelQueries({ queryKey })
      queryClient.setQueryData(
        queryKey,
        (threads) => threads && patchById(threads, threadId, { unread: false }),
      )
      const patchedAt = queryClient.getQueryState(queryKey)?.dataUpdatedAt
      return { refetching, patchedAt }
    },
    onSettled: (_data, _error, _threadId, before) => {
      const state = queryClient.getQueryState(queryKey)
      if (
        before?.refetching ||
        state?.fetchStatus === "fetching" ||
        state?.dataUpdatedAt !== before?.patchedAt
      )
        return queryClient.invalidateQueries({ queryKey })
    },
  })
}
