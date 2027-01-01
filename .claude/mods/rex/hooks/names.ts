export type Name = { text: string; by: 'user' | 'agent' }

export type Kept = Name & { session?: string }

export type Seen = { session?: string; place?: string }

export function settled(kept: Kept | undefined, { session, place }: Seen): Name | undefined {
  if (!kept) {
    const text = session ?? place
    return text ? { text, by: 'agent' } : undefined
  }
  if (session && session !== kept.text && session !== kept.session) return { text: session, by: 'user' }
  if (place && place !== kept.text) return { text: place, by: 'agent' }
  return { text: kept.text, by: kept.by }
}

export function isShort(name: string) {
  return /^\S+(\s\S+)?$/.test(name)
}
