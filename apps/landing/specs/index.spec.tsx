import React from 'react';
import { render, screen } from '@testing-library/react';
import Page from '../src/app/page';
import BusinessOverviewPage from '../src/app/business-overview/page';
import { DEMO_URL, REPO_URL } from '../src/app/links';

describe.each([
  ['home', Page],
  ['use cases', BusinessOverviewPage],
])('%s page', (_name, Component) => {
  it('links to the demo and the source, never to a local server', () => {
    const { container } = render(<Component />);
    const links = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toContain(DEMO_URL);
    expect(links).toContain(REPO_URL);
    expect(links.filter((href) => href?.includes('localhost'))).toEqual([]);
  });
});

it('says what is real and what is simulated', () => {
  render(<Page />);
  expect(screen.getByRole('heading', { name: 'What Is Real, What Is Simulated' })).toBeTruthy();
  expect(screen.getByText(/order and stock APIs are not integrated/)).toBeTruthy();
});
