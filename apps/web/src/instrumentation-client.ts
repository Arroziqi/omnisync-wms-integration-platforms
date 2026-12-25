import { withoutRscHeader } from './demo/static-navigation';

// Next.js runs this file before the router starts.
if (process.env.NEXT_PUBLIC_DEMO_MODE === 'true') {
  window.fetch = withoutRscHeader(window.fetch.bind(window));
}
