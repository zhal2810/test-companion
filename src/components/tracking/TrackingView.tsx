import React from 'react';
import type { TrackingViewModel } from './viewModel';
import TrackingHeader from './TrackingHeader';
import DonationsSection from './DonationsSection';
import StateCostsSection from './StateCostsSection';

export default function TrackingView({ model }: { model: TrackingViewModel }) {
  return (
    <div className="space-y-4">
      <TrackingHeader model={model} />
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <DonationsSection model={model} />
        <StateCostsSection model={model} />
      </div>
    </div>
  );
}
