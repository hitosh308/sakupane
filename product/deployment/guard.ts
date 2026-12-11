import { includesToolPermission, parsePublication, publicationPath, type Channel } from '../src/lib/release.ts'
import { categoryPath, toolPath } from '../src/lib/tool.ts'

type Decision =
  | { status: 200; variant: 'enabled' | 'closed' }
  | { status: 403 | 404 | 503 }

// The hosting adapter supplies the canonical path and authenticated transport facts.
// It must serve the selected compatible static variant, or fail closed if it is missing.
export function routeDecision(
  path: string, channel: Channel, secureCanonicalRequest: boolean, previewAuthorized: boolean,
  stateBody: string | null,
): Decision {
  if (!secureCanonicalRequest || (channel === 'preview' && !previewAuthorized)) return { status: 403 }

  let permitted = false
  let valid = false
  if (stateBody !== null) {
    try {
      permitted = includesToolPermission(parsePublication(stateBody, channel))
      valid = true
    } catch {
      // An unreadable or incompatible state can only close delivery.
    }
  }

  if (path === publicationPath) {
    return valid ? { status: 200, variant: 'enabled' } : { status: 503 }
  }
  if (path === toolPath || path === categoryPath) {
    return permitted ? { status: 200, variant: 'enabled' } : { status: 404 }
  }
  if (path === '/' || path === '/catalog/' || path === '/panel/' ||
      path === '/sitemap.xml' || path === '/about/') {
    return { status: 200, variant: permitted ? 'enabled' : 'closed' }
  }
  if (/^\/_astro\/[\w.-]+$/.test(path)) return { status: 200, variant: permitted ? 'enabled' : 'closed' }
  return { status: 404 }
}
