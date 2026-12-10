import { render } from 'preact'
import { App } from './components/App'

declare const __POC_APP_VERSION__: string

const root = document.querySelector<HTMLElement>('[data-poc-app]')
if (root) {
  const { id, page, version } = root.dataset
  if (version === __POC_APP_VERSION__ && (page === 'panel' || page === 'catalog' || page === 'tool' || page === 'erase')) {
    render(<App id={id} page={page} version={version} />, root)
  }
}
