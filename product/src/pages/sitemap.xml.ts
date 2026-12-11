import type { APIRoute } from 'astro'
import { channel, publicPaths } from '../lib/static.ts'

const xml = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export const GET: APIRoute = ({ site }) => {
  const paths = site && channel === 'public'
    ? publicPaths.map(path => `<url><loc>${xml(new URL(path, site).href)}</loc></url>`)
    : []
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.join('')}</urlset>\n`,
    { headers: { 'Content-Type': 'application/xml; charset=utf-8' } },
  )
}
