import React, { lazy, Suspense } from 'react';
import { TYPE_INFO } from '../constants';

const Studio = lazy(() => import('../../../components/seller/ListingStudio3D'));

// A failed optional graphics chunk must leave the product form usable.
export default class ListingPreviewStage extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    const { activeType = 'physical', height } = this.props;
    const { icon: Icon, label } = TYPE_INFO[activeType];
    const fallback = (
      <div className="sd-card grid place-content-center justify-items-center gap-2 text-sm"
        style={{ height: 'var(--preview-height, ' + height + 'px)' }}>
        <Icon size={40} aria-hidden="true" />{label}
      </div>
    );
    return this.state.failed ? fallback : <Suspense fallback={fallback}><Studio {...this.props} /></Suspense>;
  }
}
