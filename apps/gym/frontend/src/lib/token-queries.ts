// The scoped tokens as two screens show them (Settings → API tokens, Use your subscription): one
// list, kept up to date by what making and revoking a token answers.
import { useMutation } from '@tanstack/react-query'
import { queryClient, trpc } from './query.ts'
import type { ApiToken } from './api-tokens.ts'

// Both answers carry the list as it is now, so it is put in place, not asked for again.
const keepList = async ({ tokens }: { tokens: ApiToken[] }): Promise<void> => {
  const { queryKey } = trpc.tokens.list.queryOptions()
  // One asked for before this change would put the old list back.
  await queryClient.cancelQueries({ queryKey })
  queryClient.setQueryData(queryKey, was => was && { ...was, tokens })
  // Never loaded, or failed: asked for now.
  if (!queryClient.getQueryData(queryKey)) void queryClient.invalidateQueries({ queryKey })
}
// Its answer holds the secret, which is forgotten as soon as the sheet that shows it closes.
export const useCreateToken = () => useMutation(trpc.tokens.create.mutationOptions({ onSuccess: keepList, gcTime: 0 }))
/** Revokes one token, or every one when no id is given. */
export const useRevokeToken = () => useMutation(trpc.tokens.revoke.mutationOptions({ onSuccess: keepList }))
