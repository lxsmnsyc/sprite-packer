/* @refresh reload */
import { render } from 'solid-js/web';
import App from './App';
import './index.css';
import PMDApp from './PMD';

const root = document.getElementById('root');

if (root) {
  render(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has('pmd')) {
      return <PMDApp />;
    }
    return <App />;
  }, root);
}
