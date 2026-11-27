// Demo usecases for SpotlightNav. Not mounted by the app.
import { MemoryRouter } from 'react-router-dom';
import { Component } from '@/components/ui/spotlight-button';

const DemoOne = () => {
  return (
    <MemoryRouter>
      <Component />
    </MemoryRouter>
  );
};

export { DemoOne };
