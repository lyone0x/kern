import { platform as browserPlatform } from './browser'
import { WailsPlatform } from './wails'
import type { Platform } from './contract'

export const platform: Platform = import.meta.env.VITE_PLATFORM === 'wails' ? new WailsPlatform() : browserPlatform
