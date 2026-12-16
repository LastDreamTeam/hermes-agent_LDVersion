import { atom } from 'nanostores'

// The shell can count and search shared cards without loading the chat plugin eagerly.
export const $sharedBotIndex = atom<readonly string[]>([])
