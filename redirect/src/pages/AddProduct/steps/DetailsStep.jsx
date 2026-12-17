import React from 'react';
import DigitalDetailsStep from './details/DigitalDetailsStep';
import PhysicalDetailsStep from './details/PhysicalDetailsStep';
import ServiceDetailsStep from './details/ServiceDetailsStep';
import ExternalDetailsStep from './details/ExternalDetailsStep';

const DetailsStep = (props) => {
  switch (props.form.type) {
    case 'digital': return <DigitalDetailsStep {...props} />;
    case 'physical': return <PhysicalDetailsStep {...props} />;
    case 'service': return <ServiceDetailsStep {...props} />;
    case 'external': return <ExternalDetailsStep {...props} />;
    default: return null;
  }
};

export default DetailsStep;