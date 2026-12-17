import React from 'react';
import { Check, Save } from 'lucide-react';

export default function SellerSettingsSection({
  settings,
  setSettings,
  storeNameRef,
  saving = false,
  saveMessage = null,
  onSave,
}) {
  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="sd-display text-2xl font-semibold">Settings</h1>
        <p className="text-sm mt-1" style={{ color: 'var(--sd-text-secondary)' }}>
          Update your public store details and social links.
        </p>
      </div>

      {saveMessage && (
        <div
          role="status"
          className="p-3.5 rounded-lg border text-sm flex items-center gap-2"
          style={{
            borderColor: saveMessage.type === 'error' ? 'var(--sd-danger)' : 'var(--sd-success)',
            color: saveMessage.type === 'error' ? 'var(--sd-danger)' : 'var(--sd-success)',
            background: 'var(--sd-bg-surface)',
          }}
        >
          {saveMessage.type === 'success' && <Check size={15} />}
          <span>{saveMessage.text}</span>
        </div>
      )}

      {/* Store Profile */}
      <section className="sd-card p-5 sm:p-6 space-y-4">
        <h2 className="sd-display text-lg font-semibold">Store profile</h2>

        <div>
          <label
            htmlFor="sd-store-name"
            className="block text-xs font-medium mb-1.5"
            style={{ color: 'var(--sd-text-secondary)' }}
          >
            Store name
          </label>
          <input
            id="sd-store-name"
            maxLength={80}
            ref={storeNameRef}
            value={settings.storeName || ''}
            onChange={(e) => setSettings((s) => ({ ...s, storeName: e.target.value }))}
            placeholder="Your storefront display name"
            className="sd-input"
          />
        </div>

        <div>
          <label
            htmlFor="sd-store-bio"
            className="block text-xs font-medium mb-1.5"
            style={{ color: 'var(--sd-text-secondary)' }}
          >
            Short tagline ({(settings.bio || '').length}/300)
          </label>
          <textarea
            id="sd-store-bio"
            rows={2}
            maxLength={300}
            value={settings.bio || ''}
            onChange={(e) => setSettings((s) => ({ ...s, bio: e.target.value }))}
            placeholder="One or two lines introducing what you make or curate"
            className="sd-input"
            style={{ minHeight: 74 }}
          />
        </div>

        <div>
          <label
            htmlFor="sd-public-location"
            className="block text-xs font-medium mb-1.5"
            style={{ color: 'var(--sd-text-secondary)' }}
          >
            Public city / state
          </label>
          <input
            id="sd-public-location"
            maxLength={80}
            value={settings.publicLocation || ''}
            onChange={(e) => setSettings((s) => ({ ...s, publicLocation: e.target.value }))}
            placeholder="e.g., Jaipur, Rajasthan"
            className="sd-input"
          />
          <p className="text-[11px] mt-1" style={{ color: 'var(--sd-text-muted)' }}>
            Shown on your storefront and Local &amp; Handmade listings. Keep street addresses private.
          </p>
        </div>

        <div
          className="pt-2 border-t grid grid-cols-1 sm:grid-cols-2 gap-3"
          style={{ borderColor: 'var(--sd-border)' }}
        >
          {['instagram', 'twitter', 'website', 'youtube'].map((platform) => (
            <div key={platform}>
              <label
                htmlFor={`sd-social-${platform}`}
                className="block text-xs font-medium mb-1 capitalize"
                style={{ color: 'var(--sd-text-secondary)' }}
              >
                {platform}
              </label>
              <input
                id={`sd-social-${platform}`}
                value={settings.socialLinks?.[platform] || ''}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    socialLinks: { ...(s.socialLinks || {}), [platform]: e.target.value },
                  }))
                }
                placeholder={`https://${platform === 'website' ? 'yourstore.in' : `${platform}.com/...`}`}
                className="sd-input"
              />
            </div>
          ))}
        </div>
      </section>

      <div className="flex items-center justify-end">
        <button type="button" onClick={onSave} disabled={saving} className="sd-btn-primary">
          <Save size={15} />
          <span>{saving ? 'Saving…' : 'Save settings'}</span>
        </button>
      </div>
    </div>
  );
}
