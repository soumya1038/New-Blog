import React from 'react';
import { APP_VERSION } from '../generated/appVersion';

const AuthVersionBadge = ({ C }) => (
  <div
    aria-label={`Lekhon app version ${APP_VERSION}`}
    style={{
      marginTop: 16,
      paddingTop: 14,
      borderTop: `1px solid ${C.divider}`,
      textAlign: 'center',
    }}
  >
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 24,
        padding: '4px 10px',
        borderRadius: 999,
        background: C.inputBg,
        border: `1px solid ${C.inputBorder}`,
        color: C.dim,
        fontSize: 11,
        fontWeight: 700,
        letterSpacing: '0.04em',
      }}
    >
      Lekhon v{APP_VERSION}
    </span>
  </div>
);

export default AuthVersionBadge;
