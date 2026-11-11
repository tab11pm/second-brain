// Rough token count from characters (about four per token); used to size inputs before a call.
export function estimateTokens(chars: number): number {
  return Math.ceil(chars / 4);
}
