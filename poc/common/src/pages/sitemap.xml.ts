import { publicTools } from '../lib/static'
import { toolPath } from '../lib/tools'
import type { APIRoute } from 'astro'

export const GET: APIRoute = ({ site }) => new Response(
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
  ['/', '/catalog/', ...publicTools.map(tool => toolPath(tool.id))]
    .map(path => '<url><loc>' + new URL(path, site).href + '</loc></url>').join('') +
  '</urlset>\n',
  { headers: { 'Content-Type': 'application/xml' } },
)
