import { render } from 'preact'
import { App } from './components/App'
import { erasePath, persistent, toolById, toolPath } from './lib/tools'

declare const __POC_APP_VERSION__: string

const root = document.querySelector<HTMLElement>('[data-poc-app]')
if (root) {
  const { id, page, version } = root.dataset
  const path = location.pathname.replace(/\/index\.html$/, '/')
  if (version === __POC_APP_VERSION__ && (
    ((page === 'panel' || page === 'catalog') && !id && path === '/' + page + '/') ||
    (page === 'tool' && id && toolById.has(id) && path === toolPath(id)) ||
    (page === 'erase' && id && persistent(id) && path === erasePath(id))
  )) {
    render(<App id={id} page={page} version={version} />, root)
  }
}
